import { Cli, z } from 'incur'
import { encodeFunctionData, getAddress, isAddressEqual, toHex, zeroAddress } from 'viem'
import { packetToBytes } from 'viem/ens'
import { clientFromContext, contractFromOption, globalEnv, globalOptions } from '../lib/context.ts'
import { dnsRegistrarAbi, dnssecOracleAbi } from '../lib/contracts.ts'
import { DEFAULT_DOH, proveEnsRecord } from '../lib/dnssec.ts'
import { eth2ldLabelForName, validateName } from '../lib/utils.ts'

export const importCommand = Cli.create('import', {
  description:
    'Generate calldata to import a DNS name into ENSv2. Gets the DNSSEC proof of the TXT record at _ens.<name>, whose a=0x... value is the new owner. Anyone can send the transaction, unless --resolver or --subregistry is set.',
  args: z.object({
    name: z.string().describe('DNS name to import (e.g. name.co)'),
  }),
  options: globalOptions.merge(
    z.object({
      registrar: z.string().optional().describe('ENSv2 DNSRegistrar address (required)'),
      resolver: z
        .string()
        .optional()
        .describe('Resolver to set (default: the default resolver of the registrar)'),
      subregistry: z.string().optional().describe('Subregistry to set (default: none)'),
      doh: z.string().optional().describe(`DNS-over-HTTPS endpoint (default: ${DEFAULT_DOH})`),
    }),
  ),
  env: globalEnv,
  async run(c) {
    const { client } = clientFromContext(c)
    const name = validateName(c.args.name)
    if (eth2ldLabelForName(name) != null) {
      throw new Error(`"${name}" is a .eth name. Only DNS names can be imported.`)
    }
    const registrar = await contractFromOption(c, 'registrar', c.options.registrar)
    const read = { address: registrar, abi: dnsRegistrarAbi } as const
    const dnsName = toHex(packetToBytes(name))
    const [isClaimable, defaultResolver, oracle] = await Promise.all([
      client.readContract({ ...read, functionName: 'isClaimable', args: [dnsName] }),
      client.readContract({ ...read, functionName: 'defaultResolver' }),
      client.readContract({ ...read, functionName: 'DNSSEC_ORACLE' }),
    ])
    if (!isClaimable) {
      throw new Error(`"${name}" cannot be imported. Use a name directly under a public suffix.`)
    }
    const anchors = await client.readContract({
      address: oracle,
      abi: dnssecOracleAbi,
      functionName: 'anchors',
    })
    const { address, signedAt, proof } = await proveEnsRecord({ name, anchors, doh: c.options.doh })
    const owner = getAddress(address)
    const resolver = c.options.resolver ? getAddress(c.options.resolver) : defaultResolver
    const subregistry = c.options.subregistry ? getAddress(c.options.subregistry) : zeroAddress
    const isDefault =
      isAddressEqual(resolver, defaultResolver) && isAddressEqual(subregistry, zeroAddress)

    return {
      to: registrar,
      data: encodeFunctionData({
        abi: dnsRegistrarAbi,
        functionName: 'claim',
        args: [dnsName, subregistry, resolver, proof],
      }),
      value: '0',
      name,
      owner,
      resolver,
      subregistry,
      proofSignedAt: new Date(signedAt * 1000).toISOString(),
      version: 'v2',
      note: isDefault
        ? 'Anyone can send this transaction. The name goes to the owner in DNS.'
        : `Transaction must be sent from ${owner}, because it sets a resolver or a subregistry.`,
    }
  },
})
