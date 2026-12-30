import { Cli, z } from 'incur'
import { encodeFunctionData, getAddress, isAddressEqual, toHex, zeroAddress } from 'viem'
import { labelhash, packetToBytes } from 'viem/ens'
import {
  clientFromContext,
  contractFromOption,
  globalEnv,
  globalOptions,
  type Context,
} from '../lib/context.ts'
import { dnsRegistrarAbi, dnssecOracleAbi, tldOracleAbi, v2RegistryAbi } from '../lib/contracts.ts'
import { DEFAULT_DOH, proveEnsRecord } from '../lib/dnssec.ts'
import { eth2ldLabelForName, normalizeName, validateName } from '../lib/utils.ts'
import { V2Status } from '../lib/v2.ts'

const tldArgs = z.object({ tld: z.string().describe('TLD, without the dot (e.g. co)') })
const oracleOptions = globalOptions.merge(
  z.object({ oracle: z.string().optional().describe('TLD Oracle address (required)') }),
)
const proofOptions = oracleOptions.merge(
  z.object({
    doh: z.string().optional().describe(`DNS-over-HTTPS endpoint (default: ${DEFAULT_DOH})`),
  }),
)
const date = (seconds: number | bigint) =>
  Number(seconds) === 0 ? null : new Date(Number(seconds) * 1000).toISOString()

type TldContext = Context & { args: { tld: string }; options: { oracle?: string; doh?: string } }

/** Reads what the TLD Oracle and the ENSv2 root registry hold for a TLD. */
async function readTld(c: TldContext) {
  const { client } = clientFromContext(c)
  const tld = normalizeName(c.args.tld)
  if (tld.includes('.')) throw new Error(`"${tld}" is not a TLD. Expected one label (e.g. co).`)
  if (tld === 'eth') throw new Error('.eth has no DNS operator, so it cannot be claimed.')
  const oracle = await contractFromOption(c, 'oracle', c.options.oracle)
  const read = { address: oracle, abi: tldOracleAbi } as const
  const args = [BigInt(labelhash(tld))] as const
  const [root, verifier, config, pending, assigned, releasing, reclaimReady, pausedUntil, block] =
    await Promise.all([
      client.readContract({ ...read, functionName: 'ROOT' }),
      client.readContract({ ...read, functionName: 'verifier' }),
      client.readContract({ ...read, functionName: 'config' }),
      client.readContract({ ...read, functionName: 'pending', args }),
      client.readContract({ ...read, functionName: 'assigned', args }),
      client.readContract({ ...read, functionName: 'releasing', args }),
      client.readContract({ ...read, functionName: 'reclaimReady', args }),
      client.readContract({ ...read, functionName: 'pausedUntil' }),
      client.getBlock(),
    ])
  const entry = { address: root, abi: v2RegistryAbi } as const
  const [state, owner] = await Promise.all([
    client.readContract({ ...entry, functionName: 'getState', args }),
    client.readContract({ ...entry, functionName: 'findOwner', args: [tld] }),
  ])
  const [operator, policyHash, ready, isUpdate] = pending
  const [isAssigned, signedAt, assignedPolicy] = assigned
  const claim = isAddressEqual(operator, zeroAddress)
    ? null
    : { operator, policyHash, isUpdate, ready, end: ready + BigInt(config[1]) }
  return {
    ...{ tld, oracle, root, verifier, state, owner, claim, reclaimReady, pausedUntil },
    assignment: isAssigned ? { signedAt, policyHash: assignedPolicy } : null,
    releaseReady: releasing[1],
    now: block.timestamp,
  }
}
type Tld = Awaited<ReturnType<typeof readTld>>

/** Gets the DNSSEC proof of the operator's record at _ens.<tld>, and builds the transaction that uses it. */
async function proofTransaction(
  c: TldContext,
  { tld, oracle, verifier }: Tld,
  functionName: 'propose' | 'execute' | 'renew',
  check: (record: { operator: `0x${string}`; policyHash: `0x${string}`; signedAt: number }) => void,
) {
  const anchors = await clientFromContext(c).client.readContract({
    address: verifier,
    abi: dnssecOracleAbi,
    functionName: 'anchors',
  })
  const { record, address, policyHash, signedAt, proof } = await proveEnsRecord({
    name: tld,
    anchors,
    doh: c.options.doh,
  })
  if (!policyHash) {
    throw new Error(
      `The TXT record at ${record} has no policy hash. Add policy_hash=0x... (32 bytes)`,
    )
  }
  const operator = getAddress(address)
  check({ operator, policyHash, signedAt })
  return {
    to: oracle,
    data: encodeFunctionData({ abi: tldOracleAbi, functionName, args: [tld, proof] }),
    value: '0',
    tld,
    operator,
    policyHash,
    proofSignedAt: date(signedAt),
    version: 'v2',
  }
}

function assertNotPaused({ pausedUntil, now }: Tld) {
  if (now < pausedUntil) throw new Error(`The TLD Oracle is paused until ${date(pausedUntil)}.`)
}

export const tldCommands = Cli.create('tld', {
  description: 'Claim and manage a TLD in ENSv2, for the operator of the TLD',
})
  .command('status', {
    description: 'Show who holds a TLD in ENSv2, and any open claim, release or return.',
    args: tldArgs,
    options: oracleOptions,
    env: globalEnv,
    async run(c) {
      const t = await readTld(c)
      return {
        tld: t.tld,
        status:
          { [V2Status.RESERVED]: 'RESERVED', [V2Status.REGISTERED]: 'REGISTERED' }[
            t.state.status
          ] ?? 'AVAILABLE',
        owner: isAddressEqual(t.owner, zeroAddress) ? null : t.owner,
        isClaimed: t.assignment != null,
        expiryDate: t.assignment ? date(t.state.expiry) : null,
        policyHash: t.assignment?.policyHash ?? null,
        lastProofSignedAt: t.assignment ? date(t.assignment.signedAt) : null,
        pendingClaim: t.claim && {
          operator: t.claim.operator,
          policyHash: t.claim.policyHash,
          isUpdate: t.claim.isUpdate,
          canFinishFrom: date(t.claim.ready),
          canFinishUntil: date(t.claim.end),
        },
        releaseReadyAt: date(t.releaseReady),
        returnToDaoReadyAt: date(t.reclaimReady),
        pausedUntil: t.now < t.pausedUntil ? date(t.pausedUntil) : null,
        oracle: t.oracle,
        rootRegistry: t.root,
      }
    },
  })
  .command('claim', {
    description:
      'Generate calldata to start the claim of a TLD, or a change of its policy hash. Needs a DNSSEC-signed TXT record at _ens.<tld> with the values a=0x... and policy_hash=0x... . After the wait, run "ens tld finish".',
    args: tldArgs,
    options: proofOptions,
    env: globalEnv,
    async run(c) {
      const t = await readTld(c)
      if (t.claim) {
        throw new Error(
          `.${t.tld} already has an open claim for ${t.claim.operator}. It can be finished from ${date(t.claim.ready)}.`,
        )
      }
      return proofTransaction(c, t, 'propose', ({ policyHash }) => {
        if (t.assignment?.policyHash === policyHash) {
          throw new Error(`.${t.tld} is already claimed with this policy hash.`)
        }
      })
    },
  })
  .command('finish', {
    description:
      'Generate calldata to finish the claim of a TLD after its wait. The TXT record at _ens.<tld> must have a signature from after the wait.',
    args: tldArgs,
    options: proofOptions,
    env: globalEnv,
    async run(c) {
      const t = await readTld(c)
      const { claim } = t
      if (!claim) throw new Error(`.${t.tld} has no open claim. Run "ens tld claim" first.`)
      if (t.now < claim.ready) {
        throw new Error(`The claim of .${t.tld} can be finished from ${date(claim.ready)}.`)
      }
      assertNotPaused(t)
      return proofTransaction(c, t, 'execute', ({ operator, policyHash, signedAt }) => {
        if (!isAddressEqual(operator, claim.operator) || policyHash !== claim.policyHash) {
          throw new Error(`The TXT record at _ens.${t.tld} changed after the claim started.`)
        }
        if (BigInt(signedAt) < claim.ready) {
          throw new Error(
            `The TXT record at _ens.${t.tld} was signed at ${date(signedAt)}. Sign it again: the signature must be from ${date(claim.ready)} or later.`,
          )
        }
      })
    },
  })
  .command('renew', {
    description:
      'Generate calldata to renew a claimed TLD. The TXT record at _ens.<tld> must still name the holder, with a newer signature than the last proof. This also cancels an open release.',
    args: tldArgs,
    options: proofOptions,
    env: globalEnv,
    async run(c) {
      const t = await readTld(c)
      const { assignment } = t
      if (!assignment) throw new Error(`.${t.tld} is not claimed, so it cannot be renewed.`)
      return proofTransaction(c, t, 'renew', ({ operator, signedAt }) => {
        if (!isAddressEqual(operator, t.owner)) {
          throw new Error(
            `The TXT record at _ens.${t.tld} names ${operator}, but ${t.owner} holds it.`,
          )
        }
        if (signedAt <= assignment.signedAt) {
          throw new Error(
            `The TXT record at _ens.${t.tld} has no newer signature than the last proof (${date(assignment.signedAt)}).`,
          )
        }
      })
    },
  })
  .command('disable', {
    description:
      'Generate calldata to disable a DNS name under a claimed TLD. The name loses its owner and stops resolving in ENS. Only the holder of the TLD can send it, and a newer DNS proof enables the name again.',
    args: z.object({ name: z.string().describe('DNS name to disable (e.g. name.co)') }),
    options: globalOptions.merge(
      z.object({
        registrar: z.string().optional().describe('ENSv2 DNSRegistrar address (required)'),
      }),
    ),
    env: globalEnv,
    async run(c) {
      const { client } = clientFromContext(c)
      const name = validateName(c.args.name)
      if (eth2ldLabelForName(name) != null) {
        throw new Error(`"${name}" is a .eth name. Only DNS names can be disabled.`)
      }
      const registrar = await contractFromOption(c, 'registrar', c.options.registrar)
      const read = { address: registrar, abi: dnsRegistrarAbi } as const
      const dnsName = toHex(packetToBytes(name))
      const tld = name.split('.').at(-1)!
      const [isClaimable, safe, root] = await Promise.all([
        client.readContract({ ...read, functionName: 'isClaimable', args: [dnsName] }),
        client.readContract({ ...read, functionName: 'TOKEN_OWNER' }),
        client.readContract({ ...read, functionName: 'ROOT_REGISTRY' }),
      ])
      if (!isClaimable) {
        throw new Error(`"${name}" cannot be disabled. Use a name directly under a public suffix.`)
      }
      const operator = await client.readContract({
        address: root,
        abi: v2RegistryAbi,
        functionName: 'findOwner',
        args: [tld],
      })
      if (isAddressEqual(operator, safe) || isAddressEqual(operator, zeroAddress)) {
        throw new Error(`.${tld} is not claimed, so no operator can disable "${name}".`)
      }
      return {
        to: registrar,
        data: encodeFunctionData({
          abi: dnsRegistrarAbi,
          functionName: 'disable',
          args: [dnsName],
        }),
        value: '0',
        name,
        operator,
        version: 'v2',
        note: `Transaction must be sent from ${operator}, the holder of .${tld}.`,
      }
    },
  })
