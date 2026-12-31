// Routing of DNS names and TLDs, against an in-memory chain. No fork or network is needed.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  decodeFunctionData,
  encodeFunctionResult,
  maxUint64,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { labelhash, namehash } from 'viem/ens'
import {
  addresses,
  ensRegistryAbi,
  universalResolverAbi,
  v1BridgeResolverAbi,
  v2RegistryAbi,
} from '../src/lib/contracts.ts'

setDefaultTimeout(60_000)

const v1 = addresses.mainnet
const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address
const ROOT = address(0x100)
const ETH = address(0x101)
const CO = address(0x102)
const SUB = address(0x103)
const BRIDGE = address(0x200)
const REGISTRAR = address(0x201) // not a resolver; a disabled name points at it
const RESOLVER = address(0x202)
const SAFE = address(0x300)
const OWNER = address(0x301)

type Entry = {
  status: number
  owner?: Address
  resolver?: Address
  child?: Address
  version?: bigint
  expiry?: bigint
}
const registries: Record<Address, Record<string, Entry>> = {
  [ROOT]: {
    eth: { status: 2, owner: SAFE, child: ETH },
    co: { status: 2, owner: SAFE, resolver: BRIDGE, child: CO },
    com: { status: 2, owner: SAFE, resolver: BRIDGE },
  },
  [ETH]: {
    alice: { status: 2, owner: OWNER, resolver: RESOLVER, child: SUB, expiry: 2_000_000_000n },
    bridged: { status: 2, owner: OWNER, resolver: BRIDGE, expiry: 2_000_000_000n },
  },
  [CO]: {
    imported: { status: 2, owner: OWNER, resolver: BRIDGE, child: SUB },
    bare: { status: 2, owner: OWNER, resolver: BRIDGE },
    reserved: { status: 1, resolver: BRIDGE },
    disabled: { status: 1, resolver: REGISTRAR, version: 1n },
  },
  [SUB]: { sub: { status: 2, owner: OWNER, resolver: RESOLVER } },
}
const v1Owners: Record<Hex, Address> = {
  [namehash('co')]: REGISTRAR,
  [namehash('com')]: REGISTRAR,
  [namehash('reserved.co')]: OWNER,
  [namehash('legacy.com')]: OWNER,
}

const abi = [
  ...v2RegistryAbi,
  ...ensRegistryAbi,
  ...universalResolverAbi,
  ...v1BridgeResolverAbi,
  ...parseAbi([
    'function ETH_REGISTRY() view returns (address)',
    'function getData(uint256 id) view returns (address owner, uint32 fuses, uint64 expiry)',
    'function nameExpires(uint256 id) view returns (uint256)',
    'function proxyLogic() view returns (address)',
  ]),
] as const

/** The deepest resolver on the path to a DNS-encoded name. */
function findResolver(dnsName: Hex): Address {
  const bytes = Buffer.from(dnsName.slice(2), 'hex')
  const labels: string[] = []
  for (let i = 0; bytes[i]; i += bytes[i]! + 1) {
    labels.unshift(bytes.subarray(i + 1, i + 1 + bytes[i]!).toString())
  }
  let registry: Address | undefined = ROOT
  let resolver: Address = zeroAddress
  for (const label of labels) {
    const entry: Entry | undefined = registry && registries[registry]?.[label]
    if (entry?.resolver) resolver = entry.resolver
    registry = entry?.child
  }
  return resolver
}

function call(to: Address, data: Hex): Hex | null {
  const { functionName, args } = decodeFunctionData({ abi, data }) as unknown as {
    functionName: string
    args: any[]
  }
  const returns = (result: any) => encodeFunctionResult({ abi, functionName, result } as any) as Hex
  const entries = registries[to]
  if (entries) {
    if (functionName === 'getState') {
      const [label, e] = Object.entries(entries).find(
        ([l]) => BigInt(labelhash(l)) >> 32n === args[0] >> 32n,
      ) ?? [null, { status: 0 } as Entry]
      const id = ((label ? BigInt(labelhash(label)) : args[0]) >> 32n) << 32n
      return returns({
        status: e.status,
        expiry: e.status ? (e.expiry ?? maxUint64) : 0n,
        latestOwner: e.owner ?? zeroAddress,
        tokenId: id + (e.version ?? 0n),
        resource: id,
      })
    }
    const entry = entries[args[0]]
    if (functionName === 'getSubregistry') return returns(entry?.child ?? zeroAddress)
    if (functionName === 'getResolver') return returns(entry?.resolver ?? zeroAddress)
    if (functionName === 'findOwner') return returns(entry?.owner ?? zeroAddress)
    return null
  }
  if (to === v1.universalResolver.toLowerCase()) {
    if (functionName === 'supportsInterface' || functionName === 'isENSv2') return returns(true)
    if (functionName === 'ROOT_REGISTRY') return returns(ROOT)
    if (functionName === 'findResolver') return returns([findResolver(args[0]), namehash(''), 0n])
    return null
  }
  // The registrar also has ENS_REGISTRY_V1, but only the bridge is a resolver.
  if (to === BRIDGE || to === REGISTRAR) {
    if (functionName === 'ENS_REGISTRY_V1') return returns(v1.registry)
    if (functionName === 'supportsInterface') return returns(to === BRIDGE)
  }
  if (functionName === 'owner') return returns(v1Owners[args[0] as Hex] ?? zeroAddress)
  if (functionName === 'resolver') return returns(zeroAddress)
  if (functionName === 'ETH_REGISTRY') return returns(ETH)
  if (functionName === 'getData') return returns([zeroAddress, 0, 0n])
  if (functionName === 'nameExpires') return returns(0n)
  if (functionName === 'proxyLogic') return returns(address(0x400))
  return null
}

let server: ReturnType<typeof Bun.serve>
beforeAll(() => {
  const answer = ({ id, method, params }: any) => {
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    if (method === 'eth_chainId') return reply('0x1')
    if (method === 'eth_getCode') return reply('0x')
    if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
    let result: Hex | null = null
    try {
      result = call(params[0].to.toLowerCase(), params[0].data)
    } catch {}
    return result
      ? reply(result)
      : { jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted', data: '0x' } }
  }
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const body: any = await req.json()
      return Response.json(Array.isArray(body) ? body.map(answer) : answer(body))
    },
  })
})
afterAll(() => server?.stop(true))

async function ens(...args: string[]): Promise<any> {
  const rpc = `http://127.0.0.1:${server.port}`
  const proc = Bun.spawn(['bun', 'src/index.ts', ...args, '--rpc', rpc, '--format', 'json'], {
    cwd: new URL('..', import.meta.url).pathname,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  const json = JSON.parse(out)
  if (code !== 0) throw new Error(json.message)
  return json
}
const ONE = address(1)
const addressIs = (value: string, expected: Address) =>
  expect(value.toLowerCase()).toBe(expected.toLowerCase())

describe('DNS names and TLDs', () => {
  test('whois reads an imported name from ENSv2 while it resolves through the bridge', async () => {
    expect(await ens('whois', 'imported.co')).toMatchObject({
      kind: 'v2',
      status: 'REGISTERED',
      expiry: maxUint64.toString(),
      expiryDate: null,
    })
  })

  test('whois keeps reading reserved and unknown DNS names from ENSv1', async () => {
    expect(await ens('whois', 'reserved.co')).toMatchObject({ kind: 'v1' })
    expect(await ens('whois', 'unknown.co')).toMatchObject({ kind: 'v1', owner: null })
    expect(await ens('whois', 'legacy.com')).toMatchObject({ kind: 'v1' })
  })

  test('whois does not change for a .eth name on the bridge', async () => {
    expect(await ens('whois', 'bridged.eth')).toMatchObject({ kind: 'v1' })
    expect(await ens('whois', 'alice.eth')).toMatchObject({ kind: 'v2', status: 'REGISTERED' })
  })

  test('whois shows a disabled name as reserved', async () => {
    expect(await ens('whois', 'disabled.co')).toMatchObject({
      kind: 'v2',
      status: 'RESERVED',
      owner: null,
    })
  })

  test('whois reads a TLD from the root registry and refuses other single labels', async () => {
    const co = await ens('whois', 'co')
    expect(co).toMatchObject({ kind: 'v2', status: 'REGISTERED' })
    addressIs(co.registry, ROOT)
    await expect(ens('whois', 'alice')).rejects.toThrow('Expected a fully qualified name')
  })

  test.each([
    ['alice.eth', ETH],
    ['imported.co', CO],
    ['sub.imported.co', SUB],
    ['co', ROOT],
  ])('resolver set %s targets its parent registry', async (name, registry) => {
    const tx = await ens('resolver', 'set', name, '--resolver', ONE)
    expect(tx.version).toBe('v2')
    addressIs(tx.to, registry)
    expect(decodeFunctionData({ abi: v2RegistryAbi, data: tx.data })).toEqual({
      functionName: 'setResolver',
      args: [BigInt(labelhash(name.split('.')[0]!)), ONE],
    })
  })

  test('resolver set keeps using ENSv1 for DNS names that are not in ENSv2', async () => {
    for (const name of ['reserved.co', 'legacy.com']) {
      const tx = await ens('resolver', 'set', name, '--resolver', ONE)
      expect(tx).toMatchObject({ to: v1.registry, version: 'v1' })
    }
    await expect(ens('resolver', 'set', 'unknown.co', '--resolver', ONE)).rejects.toThrow(
      'has no owner in the ENS registry',
    )
  })

  test('resolver set still refuses .eth subnames', async () => {
    await expect(ens('resolver', 'set', 'sub.alice.eth', '--resolver', ONE)).rejects.toThrow(
      'only supports 2LD .eth names',
    )
  })

  test('resolver set refuses a disabled name and does not fall back to ENSv1', async () => {
    await expect(ens('resolver', 'set', 'disabled.co', '--resolver', ONE)).rejects.toThrow(
      'not registered on the v2 registry',
    )
  })

  test.each([
    ['alice.eth', ETH],
    ['imported.co', CO],
    ['co', ROOT],
  ])('subregistry set %s targets its parent registry', async (name, registry) => {
    addressIs((await ens('subregistry', 'set', name, '--registry', ONE)).to, registry)
  })

  test('subregistry deploy reports the TLD registry, and refuses names outside ENSv2', async () => {
    const set = await ens('subregistry', 'deploy', 'imported.co', '--deployer', ONE)
    expect(set.alreadySet).toBe(true)
    addressIs(set.subregistry, SUB)
    addressIs(set.registry, CO)
    expect(await ens('subregistry', 'deploy', 'bare.co', '--deployer', ONE)).toMatchObject({
      to: v1.v2.resolverFactory,
      alreadySet: false,
    })
    for (const name of ['reserved.co', 'legacy.com']) {
      await expect(ens('subregistry', 'deploy', name, '--deployer', ONE)).rejects.toThrow(
        'not registered in ENSv2',
      )
    }
  })

  test('subname create targets the ENSv2 parent, or ENSv1 for names outside ENSv2', async () => {
    const create = (name: string) =>
      ens('subname', 'create', name, '--owner', ONE, '--resolver', ONE, '--expiry', '9')
    addressIs((await create('new.imported.co')).to, SUB)
    addressIs((await create('new.co')).to, CO)
    await expect(create('new.bare.co')).rejects.toThrow('has no ENSv2 subregistry')
    expect((await create('new.legacy.com')).to).toBe(v1.registry)
    // .com is registered in the root registry, but it has no registry for the names below it.
    expect((await create('new.com')).to).toBe(v1.registry)
  })

  test('commands for .eth names refuse DNS names and TLDs', async () => {
    for (const command of [
      ['register', 'commit', 'imported.co', '--owner', ONE],
      ['renew', 'imported.co'],
      ['price', 'imported.co'],
      ['migrate', 'imported.co'],
    ]) {
      await expect(ens(...command)).rejects.toThrow(/\.eth/)
    }
    await expect(ens('renew', 'co')).rejects.toThrow('Expected a fully qualified name')
  })

  test('import and tld commands need a contract address', async () => {
    for (const command of [
      ['import', 'name.co'],
      ['tld', 'disable', 'name.co'],
    ]) {
      await expect(ens(...command)).rejects.toThrow('Missing --registrar <address>')
      await expect(ens(...command, '--registrar', ONE)).rejects.toThrow('No contract at')
    }
    for (const command of ['status', 'claim', 'finish', 'renew']) {
      await expect(ens('tld', command, 'co')).rejects.toThrow('Missing --oracle <address>')
      await expect(ens('tld', command, 'co', '--oracle', ONE)).rejects.toThrow('No contract at')
    }
  })

  test('import and tld commands refuse .eth names and names that are not a TLD', async () => {
    await expect(ens('import', 'alice.eth')).rejects.toThrow('is a .eth name')
    await expect(ens('tld', 'disable', 'alice.eth')).rejects.toThrow('is a .eth name')
    await expect(ens('tld', 'claim', 'eth')).rejects.toThrow('cannot be claimed')
    await expect(ens('tld', 'claim', 'name.co')).rejects.toThrow('is not a TLD')
  })
})
