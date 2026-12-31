import { z } from 'incur'
import { getAddress, isAddressEqual, zeroAddress } from 'viem'
import { labelhash } from 'viem/ens'
import { createEnsClient } from './client.ts'
import {
  addresses,
  ethRegistrarAbi,
  universalResolverAbi,
  v2RegistryAbi,
  type Chain,
} from './contracts.ts'
import { eth2ldLabelForName, normalizeName, validateName } from './utils.ts'
import { V2Status, isV1Bridge, unlessUnsupported, type V2RegistryState } from './v2.ts'

export const globalOptions = z.object({
  rpc: z.string().optional().describe('Ethereum RPC URL'),
  chain: z.enum(['mainnet', 'sepolia']).default('mainnet').describe('Chain to use'),
  universalResolver: z.string().optional().describe('Custom Universal Resolver contract address'),
})

export const globalEnv = z.object({
  ETH_RPC_URL: z.string().optional().describe('Ethereum RPC URL (fallback if --rpc not provided)'),
})

export type Context = {
  options: { rpc?: string; chain?: Chain; universalResolver?: string }
  env: { ETH_RPC_URL?: string }
}

export function clientFromContext(c: Context) {
  const chain = c.options.chain ?? 'mainnet'
  const rpc = c.options.rpc ?? c.env.ETH_RPC_URL
  return { client: createEnsClient({ rpc, chain }), chain }
}

export function universalResolverOverride(c: Context): `0x${string}` | undefined {
  return c.options.universalResolver as `0x${string}` | undefined
}

/** Spreadable `universalResolverAddress` param for viem ENS actions. */
export function universalResolverParam(c: Context) {
  const universalResolverAddress = universalResolverOverride(c)
  return universalResolverAddress ? { universalResolverAddress } : {}
}

export function universalResolverAddress(c: Context, chain: Chain): `0x${string}` {
  return universalResolverOverride(c) ?? addresses[chain].universalResolver
}

// contracts-v2 INormalizedUniversalResolver includes isENSv2().
const NORMALIZED_UNIVERSAL_RESOLVER_INTERFACE_ID = '0xfe0badd6'

/** The value of a settled read, rethrowing its error. */
export function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') throw result.reason
  return result.value
}

/** The selected Universal Resolver's ENSv2 root registry, or undefined when ENSv2 is not active. */
export async function v2RootRegistry(c: Context) {
  const { client, chain } = clientFromContext(c)
  const resolver = universalResolverAddress(c, chain)

  // Read in parallel, but in the original order of precedence: legacy resolvers revert on
  // isENSv2 and ROOT_REGISTRY, so those results only count once the earlier read allows them.
  const [supportsVersionCheck, isV2, rootRegistry] = await Promise.allSettled([
    client.readContract({
      address: resolver,
      abi: universalResolverAbi,
      functionName: 'supportsInterface',
      args: [NORMALIZED_UNIVERSAL_RESOLVER_INTERFACE_ID],
    }),
    client.readContract({ address: resolver, abi: universalResolverAbi, functionName: 'isENSv2' }),
    // Registry-walking methods moved to UniversalHelper. Read the selected UR's
    // root directly so a --universal-resolver override cannot mix deployments.
    client.readContract({
      address: resolver,
      abi: universalResolverAbi,
      functionName: 'ROOT_REGISTRY',
    }),
  ])
  if (!settled(supportsVersionCheck) || !settled(isV2)) return undefined
  const root = settled(rootRegistry)
  if (root === zeroAddress) throw new Error('ENSv2 Universal Resolver has no root registry')
  return root
}

/** The address of a contract that has no fixed deployment yet, so the user must pass it. */
export async function contractFromOption(c: Context, option: string, value: string | undefined) {
  if (!value) {
    throw new Error(
      `Missing --${option} <address>. This contract has no configured address on "${c.options.chain ?? 'mainnet'}" yet.`,
    )
  }
  const address = getAddress(value)
  const code = await clientFromContext(c).client.getCode({ address })
  if (!code || code === '0x') throw new Error(`No contract at --${option} ${address}.`)
  return address
}

/** The selected Universal Resolver's ENSv2 root and .eth registries, or undefined when ENSv2 is not active. */
async function v2Registries(c: Context) {
  const root = await v2RootRegistry(c)
  if (!root) return undefined
  const { client } = clientFromContext(c)
  const ethRegistry = await client.readContract({
    address: root,
    abi: v2RegistryAbi,
    functionName: 'getSubregistry',
    args: ['eth'],
  })
  if (ethRegistry === zeroAddress) throw new Error('ENSv2 Universal Resolver has no .eth registry')
  return { rootRegistry: root, ethRegistry }
}

function readNameState(c: Context, registry: `0x${string}`, label: string) {
  return clientFromContext(c).client.readContract({
    address: registry,
    abi: v2RegistryAbi,
    functionName: 'getState',
    args: [BigInt(labelhash(label))],
  })
}

function isMigrated(nameState: V2RegistryState) {
  // Natural expiry preserves latestOwner; explicit unregister instead bumps the
  // token version stored in the low 32 bits. Either indicates prior v2 ownership.
  const hasRegistrationHistory = (nameState.tokenId & 0xffff_ffffn) !== 0n
  return (
    nameState.status === V2Status.REGISTERED ||
    (nameState.status === V2Status.AVAILABLE &&
      (nameState.latestOwner !== zeroAddress || hasRegistrationHistory))
  )
}

/** Validates a name, and also accepts a TLD that is registered in the ENSv2 root registry. */
export async function validateNameOrTld(c: Context, input: string) {
  const name = normalizeName(input)
  if (!name.includes('.')) {
    const root = await v2RootRegistry(c)
    if (root && (await readNameState(c, root, name)).status === V2Status.REGISTERED) return name
  }
  return validateName(input)
}

/**
 * True when a name outside .eth has left ENSv1: the name or one of its parents below the TLD
 * is registered in ENSv2, was registered there before, or was disabled there. For a TLD, true
 * when it has a registry for the names below it.
 */
async function isDnsNameInV2(c: Context, rootRegistry: `0x${string}`, name: string) {
  const { client, chain } = clientFromContext(c)
  const labels = name.split('.').reverse()
  let registry = getAddress(rootRegistry)
  for (const [depth, label] of labels.entries()) {
    const read = { address: registry, abi: v2RegistryAbi, args: [label] } as const
    if (depth > 0) {
      const [state, resolver] = await Promise.all([
        unlessUnsupported(readNameState(c, registry, label)),
        unlessUnsupported(client.readContract({ ...read, functionName: 'getResolver' })),
      ])
      if (state && isMigrated(state)) return true
      // A name reserved for its ENSv1 owner resolves through ENSv1. A disabled name doesn't.
      if (state?.status === V2Status.RESERVED && resolver) {
        return !(await isV1Bridge({ client, resolver, registryV1: addresses[chain].registry }))
      }
    }
    const subregistry = await client.readContract({ ...read, functionName: 'getSubregistry' })
    if (isAddressEqual(subregistry, zeroAddress)) return false
    registry = getAddress(subregistry)
  }
  return labels.length === 1
}

export async function isV2Active(c: Context, name: string) {
  const ethRegistry = (await v2Registries(c))?.ethRegistry
  if (!ethRegistry) return { isV2: false } as const

  const label = eth2ldLabelForName(name)
  if (label == null) return { isV2: false } as const
  const nameState = await readNameState(c, ethRegistry, label)
  if (!isMigrated(nameState)) return { isV2: false } as const
  return { isV2: true, ethRegistry, nameState } as const
}

async function configuredV2Deployment(
  c: Context,
  { rootRegistry, ethRegistry }: NonNullable<Awaited<ReturnType<typeof v2Registries>>>,
) {
  const deployment = addresses[c.options.chain ?? 'mainnet'].v2
  const { client } = clientFromContext(c)
  const registrarRegistry = await client
    .readContract({
      address: deployment.registrar,
      abi: ethRegistrarAbi,
      functionName: 'ETH_REGISTRY',
    })
    .catch(async (error) => {
      // A registrar with no code is usually an RPC on the wrong chain.
      const rpcChainId = await client.getChainId()
      if (rpcChainId !== client.chain.id) {
        throw new Error(
          `The RPC is on chain ${rpcChainId}, but --chain ${c.options.chain ?? 'mainnet'} is chain ${client.chain.id}.`,
        )
      }
      throw error
    })
  if (!isAddressEqual(registrarRegistry, ethRegistry)) {
    throw new Error(
      `Configured ENSv2 registrar registry ${registrarRegistry} does not match Universal Resolver registry ${ethRegistry}`,
    )
  }
  return { ...deployment, rootRegistry, registry: ethRegistry }
}

export async function activeV2Deployment(c: Context) {
  const registries = await v2Registries(c)
  return registries ? configuredV2Deployment(c, registries) : undefined
}

export async function activeV2Name(c: Context, name: string) {
  const registries = await v2Registries(c)
  if (!registries) return undefined
  const label = eth2ldLabelForName(name)
  if (label == null) {
    if (!(await isDnsNameInV2(c, registries.rootRegistry, name))) return undefined
    return { deployment: await configuredV2Deployment(c, registries) }
  }
  // The deployment check doesn't depend on the name state, so run both reads at once.
  // It only matters for migrated names: for others, its result (or error) is ignored.
  const [nameState, deployment] = await Promise.allSettled([
    readNameState(c, registries.ethRegistry, label),
    configuredV2Deployment(c, registries),
  ])
  if (!isMigrated(settled(nameState))) return undefined
  return { deployment: settled(deployment) }
}

export async function renewalTarget(c: Context, label: string) {
  const registries = await v2Registries(c)
  if (!registries) return undefined
  const [configured, nameState] = await Promise.allSettled([
    configuredV2Deployment(c, registries),
    readNameState(c, registries.ethRegistry, label),
  ])
  const deployment = settled(configured)
  const state = settled(nameState)
  // ETHRenewerV1._isRenewable includes expired reservations in grace.
  // The contracts validate grace and duration; status alone cannot identify v1.
  const isV1 =
    state.status === V2Status.RESERVED ||
    (state.status === V2Status.AVAILABLE && state.latestOwner === zeroAddress)
  return {
    deployment,
    address: isV1 ? deployment.renewerV1 : deployment.registrar,
  }
}
