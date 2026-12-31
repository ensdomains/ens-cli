import { DEFAULT_ALGORITHMS, DEFAULT_DIGESTS, DNSProver, dohQuery } from '@ensdomains/dnsprovejs'
import { CategoryConfiguration, CategoryServiceFactory, LogLevel } from 'typescript-logging'
import { hexToBytes, hexToNumber, isAddress, isHex, size, slice, toHex, type Hex } from 'viem'

// dnsprovejs logs each DNS answer to stdout, which must hold only the output of the command.
CategoryServiceFactory.setDefaultConfiguration(new CategoryConfiguration(LogLevel.Error))

export const DEFAULT_DOH = 'https://cloudflare-dns.com/dns-query'

/** The root keys that a DNSSEC oracle trusts, from the DS records it stores. */
function decodeAnchors(anchors: Hex) {
  const keys = []
  for (let i = 0; i < size(anchors); ) {
    // Owner name (the root, 1 byte), type (2), class (2), TTL (4), length (2), then the DS data.
    const end = i + 11 + hexToNumber(slice(anchors, i + 9, i + 11))
    const ds = slice(anchors, i + 11, end)
    keys.push({
      name: '.',
      type: 'DS' as const,
      class: 'IN' as const,
      data: {
        keyTag: hexToNumber(slice(ds, 0, 2)),
        algorithm: hexToNumber(slice(ds, 2, 3)),
        digestType: hexToNumber(slice(ds, 3, 4)),
        digest: Buffer.from(hexToBytes(slice(ds, 4))),
      },
    })
    i = end
  }
  return keys
}

/** Gets the TXT records at _ens.<name>, with a DNSSEC proof from the root keys down to them. */
export async function proveEnsRecord(opts: { name: string; anchors: Hex; doh?: string }) {
  if (!/^[a-z0-9.-]+$/.test(opts.name)) {
    throw new Error(
      `"${opts.name}" is not an ASCII DNS name. Internationalized names aren't supported.`,
    )
  }
  const record = `_ens.${opts.name}`
  const prover = new DNSProver(
    dohQuery(opts.doh ?? DEFAULT_DOH),
    DEFAULT_DIGESTS,
    DEFAULT_ALGORITHMS,
    decodeAnchors(opts.anchors),
  )
  const result = await prover.queryWithProof('TXT', record).catch((error: Error) => {
    throw new Error(
      `No DNSSEC proof for the TXT record at ${record}: ${error.message || error.name}`,
    )
  })
  if (!result) {
    throw new Error(
      `No DNSSEC-signed TXT record at ${record}. Add the record, and check that DNSSEC is on for the domain.`,
    )
  }
  const { answer, proofs } = result
  const values = answer.records.flatMap(({ data }) =>
    [data].flat().map((text) => (typeof text === 'string' ? text : new TextDecoder().decode(text))),
  )
  const address = values.find((value) => value.startsWith('a='))?.slice(2)
  if (!address || !isAddress(address, { strict: false })) {
    throw new Error(`The TXT record at ${record} has no owner address. Add the value a=0x...`)
  }
  const policyHash = values.find((value) => value.startsWith('policy_hash='))?.slice(12)
  return {
    record,
    address,
    policyHash: isHex(policyHash) && size(policyHash) === 32 ? policyHash : undefined,
    /** When the TXT record was signed. The contracts call this the inception. */
    signedAt: answer.signature.data.inception,
    proof: [...proofs, answer].map((set) => ({
      rrset: toHex(set.toWire(true)),
      sig: toHex(Uint8Array.from(set.signature.data.signature)),
    })),
  }
}
