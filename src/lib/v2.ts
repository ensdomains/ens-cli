import { zeroAddress } from 'viem'
import type { ContractFunctionReturnType, PublicClient } from 'viem'
import {
  concat,
  encodeAbiParameters,
  getAddress,
  getContractAddress,
  isHex,
  isAddressEqual,
  keccak256,
  stringToBytes,
  toHex,
} from 'viem/utils'
import { labelhash, namehash } from 'viem/ens'
import {
  ethRegistrarAbi,
  ethRenewerAbi,
  v1BridgeResolverAbi,
  v2RegistryAbi,
  verifiableFactoryAbi,
} from './contracts.ts'
import { isUnsupportedCall } from './records.ts'

// Mirrors IPermissionedRegistry.Status in contracts-v2.
export enum V2Status {
  AVAILABLE,
  RESERVED,
  REGISTERED,
}

export type V2RegistryState = ContractFunctionReturnType<typeof v2RegistryAbi, 'view', 'getState'>

/** Quotes a registration. The registrar reverts on names, durations, and tokens it would reject. */
export async function getRegisterPrice(opts: {
  client: PublicClient
  registrar: `0x${string}`
  label: string
  duration: bigint
  paymentToken: `0x${string}`
}) {
  const { client, registrar, label, duration, paymentToken } = opts
  try {
    return await client.readContract({
      address: registrar,
      abi: ethRegistrarAbi,
      functionName: 'getRegisterPrice',
      args: [label, duration, paymentToken],
    })
  } catch (error) {
    if (!isUnsupportedCall(error)) throw error
    throw new Error(
      `Cannot register "${label}.eth" for ${duration} seconds with payment token ${paymentToken}. The name may be taken or reserved, the duration too short, or the token unsupported.`,
    )
  }
}

/** Quotes a renewal. The registrar and renewer revert on names, durations, and tokens they would reject. */
export async function getRenewPrice(opts: {
  client: PublicClient
  renewer: `0x${string}`
  label: string
  duration: bigint
  paymentToken: `0x${string}`
}) {
  const { client, renewer, label, duration, paymentToken } = opts
  try {
    return await client.readContract({
      address: renewer,
      abi: ethRenewerAbi,
      functionName: 'getRenewPrice',
      args: [label, duration, paymentToken],
    })
  } catch (error) {
    if (!isUnsupportedCall(error)) throw error
    throw new Error(
      `Cannot renew "${label}.eth" for ${duration} seconds with payment token ${paymentToken}. The name may be unregistered or past its grace period, the duration too short, or the token unsupported.`,
    )
  }
}

export const ROLE_UNREGISTER = 1n << 12n
export const ROLE_RENEW = 1n << 16n
export const ROLE_SET_SUBREGISTRY = 1n << 20n
export const ROLE_SET_RESOLVER = 1n << 24n
export const ROLE_UNREGISTER_ADMIN = ROLE_UNREGISTER << 128n
export const ROLE_RENEW_ADMIN = ROLE_RENEW << 128n
export const ROLE_SET_SUBREGISTRY_ADMIN = ROLE_SET_SUBREGISTRY << 128n
export const ROLE_SET_RESOLVER_ADMIN = ROLE_SET_RESOLVER << 128n
// Admin-only: PermissionedRegistry rejects transfers from owners without it.
export const ROLE_CAN_TRANSFER_ADMIN = (1n << 28n) << 128n
export const V2_DEFAULT_OWNER_ROLE_BITMAP =
  ROLE_UNREGISTER |
  ROLE_RENEW |
  ROLE_SET_SUBREGISTRY |
  ROLE_SET_RESOLVER |
  ROLE_UNREGISTER_ADMIN |
  ROLE_RENEW_ADMIN |
  ROLE_SET_SUBREGISTRY_ADMIN |
  ROLE_SET_RESOLVER_ADMIN |
  ROLE_CAN_TRANSFER_ADMIN
// ENSv2 EAC packs legal roles into the low bit of each 4-bit nybble; this is
// the all-roles grant bitmap, not a locked-roles or fuse-style mask.
export const ALL_ROLES = BigInt(
  '0x1111111111111111111111111111111111111111111111111111111111111111',
)

const USER_REGISTRY_ID = keccak256(stringToBytes('UserRegistry'))
const USER_REGISTRY_VERSION = 0n
const OWNED_RESOLVER_ID = keccak256(stringToBytes('OwnedResolver'))
const OWNED_RESOLVER_VERSION = 0n

export function v2LabelId(label: string) {
  return BigInt(labelhash(label))
}

export function parseBigIntOption(value: string | undefined, fallback: bigint) {
  return value == null ? fallback : BigInt(value)
}

export function defaultUserRegistrySalt(name: string) {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
        [USER_REGISTRY_ID, namehash(name), USER_REGISTRY_VERSION],
      ),
    ),
  )
}

export function defaultOwnedResolverSalt(owner: `0x${string}`) {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }],
        [OWNED_RESOLVER_ID, owner, OWNED_RESOLVER_VERSION],
      ),
    ),
  )
}

export async function computeOwnedResolverAddress(opts: {
  client: PublicClient
  factory: `0x${string}`
  deployer: `0x${string}`
  owner: `0x${string}`
  salt?: bigint
}) {
  const proxyLogic = await opts.client.readContract({
    address: opts.factory,
    abi: verifiableFactoryAbi,
    functionName: 'proxyLogic',
  })
  const salt = opts.salt ?? defaultOwnedResolverSalt(opts.owner)
  const outerSalt = keccak256(
    encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [opts.deployer, salt]),
  )
  const bytecode = concat([
    '0x3d604d80600a3d3981f3363d3d373d3d3d363d73',
    proxyLogic,
    '0x5af43d82803e903d91602b57fd5bf3',
    outerSalt,
  ])

  return {
    address: getContractAddress({
      bytecode,
      from: opts.factory,
      opcode: 'CREATE2',
      salt: outerSalt,
    }),
    salt,
    outerSalt,
    proxyLogic,
  }
}

export async function resolveDeployedOwnedResolver(opts: {
  client: PublicClient
  factory: `0x${string}`
  owner: `0x${string}`
}) {
  const proxy = await computeOwnedResolverAddress({
    client: opts.client,
    factory: opts.factory,
    deployer: opts.owner,
    owner: opts.owner,
  })
  const code = await opts.client.getCode({ address: proxy.address })
  return isHex(code) && code !== '0x' ? proxy.address : zeroAddress
}

export function resolverSource(option: string | undefined, resolver: `0x${string}`) {
  if (option != null) return 'option'
  return resolver === zeroAddress ? 'none' : 'ownedResolver'
}

export function splitSubname(name: string): { label: string; parent: string } {
  const dot = name.indexOf('.')
  if (dot <= 0 || dot === name.length - 1) {
    throw new Error(
      `"${name}" is not a subname. Expected at least one label under a parent (e.g. sub.parent.eth).`,
    )
  }
  return { label: name.slice(0, dot), parent: name.slice(dot + 1) }
}

/** Walks the ENSv2 registries from the root to the registry that holds the names below `name`. */
export async function getV2RegistryForName(opts: {
  client: PublicClient
  rootRegistry: `0x${string}`
  name: string
}) {
  const labels = opts.name.split('.')
  let registry = getAddress(opts.rootRegistry)
  let tldRegistry: `0x${string}` = zeroAddress

  for (let i = labels.length - 1; i >= 0; i--) {
    const label = labels[i]!
    const subregistry = await opts.client.readContract({
      address: registry,
      abi: v2RegistryAbi,
      functionName: 'getSubregistry',
      args: [label],
    })

    if (isAddressEqual(subregistry, zeroAddress)) {
      return {
        registry: zeroAddress,
        tldRegistry,
        missingName: labels.slice(i, labels.length).join('.'),
      }
    }

    registry = getAddress(subregistry)
    if (i === labels.length - 1) tldRegistry = registry
  }

  return { registry, tldRegistry, missingName: null }
}

export async function getV2ParentRegistryForName(opts: {
  client: PublicClient
  rootRegistry: `0x${string}`
  name: string
}) {
  // The root registry holds the TLDs.
  if (!opts.name.includes('.')) {
    return {
      label: opts.name,
      parent: '',
      registry: getAddress(opts.rootRegistry),
      missingName: null,
    }
  }
  const { label, parent } = splitSubname(opts.name)

  const result = await getV2RegistryForName({
    client: opts.client,
    rootRegistry: opts.rootRegistry,
    name: parent,
  })

  return { label, parent, ...result }
}

type V2Entry =
  /** The name's registry entry; state and owner are null if the registry doesn't support them. */
  | {
      readonly registry: `0x${string}`
      readonly state: V2RegistryState | null
      readonly owner: `0x${string}` | null
    }
  /** An ancestor has no subregistry, so the name has no entry in ENSv2. */
  | { readonly registry: null; readonly state: null; readonly owner: null }

/** Reads that a contract may not implement resolve to null. */
export function unlessUnsupported<T>(read: Promise<T>) {
  return read.catch((error) => {
    if (isUnsupportedCall(error)) return null
    throw error
  })
}

/** Walks the ENSv2 registries from the root to the entry for `name`, as resolution does. */
export async function findV2Entry(opts: {
  client: PublicClient
  rootRegistry: `0x${string}`
  name: string
}): Promise<V2Entry> {
  const labels = opts.name.split('.')
  let registry = getAddress(opts.rootRegistry)

  for (const label of labels.slice(1).reverse()) {
    const subregistry = await opts.client.readContract({
      address: registry,
      abi: v2RegistryAbi,
      functionName: 'getSubregistry',
      args: [label],
    })
    if (isAddressEqual(subregistry, zeroAddress))
      return { registry: null, state: null, owner: null }
    registry = getAddress(subregistry)
  }

  // Custom subregistries may only implement IRegistry.
  const label = labels[0]!
  const [state, owner] = await Promise.all([
    unlessUnsupported(
      opts.client.readContract({
        address: registry,
        abi: v2RegistryAbi,
        functionName: 'getState',
        args: [v2LabelId(label)],
      }),
    ),
    unlessUnsupported(
      opts.client.readContract({
        address: registry,
        abi: v2RegistryAbi,
        functionName: 'findOwner',
        args: [label],
      }),
    ),
  ])
  return { registry, state, owner: owner === zeroAddress ? null : owner }
}

/** ERC-165 ID of IExtendedResolver (ENSIP-10). */
const EXTENDED_RESOLVER_INTERFACE = '0x9061b923'

/**
 * True when `resolver` is an ENSv2 bridge that resolves through the ENSv1 registry: the
 * ENSV1Resolver for unmigrated names, or the DNSTLDResolver, which checks ENSv1 before DNSSEC.
 * A DNS registrar also has ENS_REGISTRY_V1, and a disabled name points at it, but it isn't a resolver.
 */
export async function isV1Bridge(opts: {
  client: PublicClient
  resolver: `0x${string}`
  registryV1: `0x${string}`
}) {
  if (isAddressEqual(opts.resolver, zeroAddress)) return false
  const read = { address: opts.resolver, abi: v1BridgeResolverAbi } as const
  const [isResolver, ...registries] = await Promise.all([
    unlessUnsupported(
      opts.client.readContract({
        ...read,
        functionName: 'supportsInterface',
        args: [EXTENDED_RESOLVER_INTERFACE],
      }),
    ),
    ...(['REGISTRY_V1', 'ENS_REGISTRY_V1'] as const).map((functionName) =>
      unlessUnsupported(opts.client.readContract({ ...read, functionName })),
    ),
  ])
  return (
    isResolver === true &&
    registries.some((registry) => registry != null && isAddressEqual(registry, opts.registryV1))
  )
}

export function formatSalt(salt: bigint) {
  return {
    salt: salt.toString(),
    saltHex: toHex(salt, { size: 32 }),
  }
}
