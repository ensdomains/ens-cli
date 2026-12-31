import { parseAbi } from 'viem/utils'

export const ethRegistrarControllerAbi = [
  {
    name: 'commit',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'commitment', type: 'bytes32' }],
    outputs: [],
  },
  {
    name: 'register',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'registration',
        type: 'tuple',
        components: [
          { name: 'label', type: 'string' },
          { name: 'owner', type: 'address' },
          { name: 'duration', type: 'uint256' },
          { name: 'secret', type: 'bytes32' },
          { name: 'resolver', type: 'address' },
          { name: 'data', type: 'bytes[]' },
          { name: 'reverseRecord', type: 'uint8' },
          { name: 'referrer', type: 'bytes32' },
        ],
      },
    ],
    outputs: [],
  },
  {
    name: 'renew',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'duration', type: 'uint256' },
      { name: 'referrer', type: 'bytes32' },
    ],
    outputs: [],
  },
  {
    name: 'rentPrice',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'duration', type: 'uint256' },
    ],
    outputs: [
      {
        name: 'price',
        type: 'tuple',
        components: [
          { name: 'base', type: 'uint256' },
          { name: 'premium', type: 'uint256' },
        ],
      },
    ],
  },
  {
    name: 'available',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'label', type: 'string' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    name: 'makeCommitment',
    type: 'function',
    stateMutability: 'pure',
    inputs: [
      {
        name: 'registration',
        type: 'tuple',
        components: [
          { name: 'label', type: 'string' },
          { name: 'owner', type: 'address' },
          { name: 'duration', type: 'uint256' },
          { name: 'secret', type: 'bytes32' },
          { name: 'resolver', type: 'address' },
          { name: 'data', type: 'bytes[]' },
          { name: 'reverseRecord', type: 'uint8' },
          { name: 'referrer', type: 'bytes32' },
        ],
      },
    ],
    outputs: [{ name: '', type: 'bytes32' }],
  },
] as const

export const ethRegistrarAbi = [
  {
    name: 'ETH_REGISTRY',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    name: 'commit',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'commitment', type: 'bytes32' }],
    outputs: [],
  },
  {
    name: 'register',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'owner', type: 'address' },
      { name: 'secret', type: 'bytes32' },
      { name: 'subregistry', type: 'address' },
      { name: 'resolver', type: 'address' },
      { name: 'duration', type: 'uint64' },
      { name: 'paymentToken', type: 'address' },
      { name: 'referrer', type: 'bytes32' },
    ],
    outputs: [{ name: 'tokenId', type: 'uint256' }],
  },
  {
    name: 'getRegisterPrice',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'duration', type: 'uint64' },
      { name: 'paymentToken', type: 'address' },
    ],
    outputs: [
      { name: 'base', type: 'uint256' },
      { name: 'premium', type: 'uint256' },
    ],
  },
  {
    name: 'isAvailable',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'label', type: 'string' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    name: 'makeCommitment',
    type: 'function',
    stateMutability: 'pure',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'owner', type: 'address' },
      { name: 'secret', type: 'bytes32' },
      { name: 'subregistry', type: 'address' },
      { name: 'resolver', type: 'address' },
      { name: 'duration', type: 'uint64' },
      { name: 'referrer', type: 'bytes32' },
    ],
    outputs: [{ name: '', type: 'bytes32' }],
  },
] as const

export const publicResolverAbi = [
  {
    name: 'setAddr',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'addr', type: 'address' },
    ],
    outputs: [],
  },
  {
    name: 'setAddr',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'coinType', type: 'uint256' },
      { name: 'addr', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    name: 'setText',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'key', type: 'string' },
      { name: 'value', type: 'string' },
    ],
    outputs: [],
  },
  {
    name: 'setContenthash',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'hash', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    name: 'multicall',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'data', type: 'bytes[]' }],
    outputs: [{ name: 'results', type: 'bytes[]' }],
  },
] as const

export const reverseRegistrarAbi = parseAbi([
  'function setName(string name) external returns (bytes32)',
])

export const baseRegistrarAbi = parseAbi([
  'function nameExpires(uint256 id) external view returns (uint256)',
  'function ownerOf(uint256 tokenId) external view returns (address)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data) external',
])

/** ICompositeResolver: implemented by ENSv2's ENSV1Resolver bridge to expose the mirrored resolver. */
export const compositeResolverAbi = parseAbi([
  'function getResolver(bytes name) view returns (address resolver, bool offchain)',
])

/** ENSv2 resolvers that mirror ENSv1: ENSV1Resolver exposes REGISTRY_V1, DNSTLDResolver ENS_REGISTRY_V1. */
export const v1BridgeResolverAbi = parseAbi([
  'function REGISTRY_V1() view returns (address)',
  'function ENS_REGISTRY_V1() view returns (address)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
])

export const ensRegistryAbi = parseAbi([
  'function owner(bytes32 node) external view returns (address)',
  'function resolver(bytes32 node) external view returns (address)',
  'function setResolver(bytes32 node, address resolver) external',
  'function setSubnodeRecord(bytes32 node, bytes32 label, address owner, address resolver, uint64 ttl) external',
])

export const universalResolverAbi = parseAbi([
  'function supportsInterface(bytes4 interfaceId) external view returns (bool)',
  'function isENSv2() external view returns (bool)',
  'function ROOT_REGISTRY() external view returns (address)',
  'function findResolver(bytes name) external view returns (address resolver, bytes32 node, uint256 offset)',
  'error DNSDecodingFailed(bytes dns)',
  'error LabelIsTooLong(string label)',
  'error LabelIsEmpty()',
])

export const v2RegistryAbi = parseAbi([
  'function getState(uint256 anyId) external view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
  'function getSubregistry(string label) external view returns (address)',
  'function getResolver(string label) external view returns (address)',
  'function findOwner(string label) external view returns (address)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expires) external returns (uint256 tokenId)',
  'function ownerOf(uint256 tokenId) external view returns (address)',
  'function setResolver(uint256 anyId, address resolver) external',
  'function setSubregistry(uint256 tokenId, address registry) external',
])

export const userRegistryAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants) external',
])

export const verifiableFactoryAbi = parseAbi([
  'function proxyLogic() external view returns (address)',
  'function deployProxy(address implementation, uint256 salt, bytes data) external returns (address)',
])

export const permissionedResolverAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls) external',
  'function supportsInterface(bytes4 interfaceId) external view returns (bool)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes) external',
  'function setText(bytes name, string key, string value) external',
  'function setContenthash(bytes name, bytes hash) external',
])

// Shared by ETHRegistrar and ETHRenewerV1.
export const ethRenewerAbi = parseAbi([
  'function renew((string label, uint64 duration, bytes32 referrer) data, address paymentToken) external',
  'function getRenewPrice(string label, uint64 duration, address paymentToken) external view returns (uint256)',
])

export const nameWrapperAbi = parseAbi([
  'function ownerOf(uint256 id) external view returns (address)',
  'function getData(uint256 id) external view returns (address owner, uint32 fuses, uint64 expiry)',
  'function getApproved(uint256 id) external view returns (address)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data) external',
  'function setResolver(bytes32 node, address resolver) external',
  'function setSubnodeRecord(bytes32 parentNode, string label, address owner, address resolver, uint64 ttl, uint32 fuses, uint64 expiry) external returns (bytes32)',
])

export const addresses = {
  mainnet: {
    registry: '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e',
    baseRegistrar: '0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85',
    controller: '0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547',
    resolver: '0xF29100983E058B709F3D539b0c765937B804AC15',
    universalResolver: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe',
    nameWrapper: '0xD4416b13d2b3a9aBae7AcD5D6C2BbDBE25686401',
    // 2026-10-26 deployment (first deployed 2026-10-02). Only used
    // while the Universal Resolver reports ENSv2.
    v2: {
      registrar: '0xD6D8369e55c94Ae8AFA714E6cF7AB5bE54D5CC81',
      renewerV1: '0x56c447F308F463A01121C41E72b0E7e7557fCb68',
      paymentToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', // USDC
      resolverFactory: '0x77510ba162dfeA3d8989E3f0928a691B345730D2',
      resolverImplementation: '0x565b0F456a04Ac9b48758190e90030623Cff57C5',
      subregistryImplementation: '0xFAA23592ACA10A6d8875b18eA86954e8EB6d8d72',
      lockedMigrationController: '0x3ceA18620883a69ED349B23328A3B6302598e51A',
      unlockedMigrationController: '0xaB821Ca676CF2e0790Fa273526a165CFa86aEB64',
    },
  },
  sepolia: {
    registry: '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e',
    baseRegistrar: '0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85',
    controller: '0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968',
    resolver: '0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5',
    universalResolver: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe',
    nameWrapper: '0x0635513f179D50A207757E05759CbD106d7dFcE8',
    // 2026-12-07 fresh deployment (contracts-v2 2d1a5f27, PR #511).
    v2: {
      registrar: '0xCb652D346b20CddECcae9083Bcf4B3A0a7999E4c',
      renewerV1: '0x1dEB5C9fBaeEAF507A812c955C62f456f439561C',
      paymentToken: '0xF1ec463D35890E30A0cC58250DB3D10Da59966D6',
      resolverFactory: '0x85dd30ad2F0aB38a1e30512Ca086F2b64c37Ec2e',
      resolverImplementation: '0x2D686e0a740E7bAE291e2eBb342f0222a1cCFE9c',
      subregistryImplementation: '0xFBF40D9Eb1938c88609144C0307343A0fF42D1F1',
      lockedMigrationController: '0x9D922711A70A824c56aEeBF23CEe08b016779D7F',
      unlockedMigrationController: '0x2EF97622168416501795149d14Ca7c7ae9f5BD47',
    },
  },
} as const

export type Chain = keyof typeof addresses

/** The ENSv2 DNSRegistrar, which imports DNS names. It has no fixed address yet. */
export const dnsRegistrarAbi = parseAbi([
  'struct RRSetWithSignature { bytes rrset; bytes sig; }',
  'function DNSSEC_ORACLE() view returns (address)',
  'function ROOT_REGISTRY() view returns (address)',
  'function TOKEN_OWNER() view returns (address)',
  'function defaultResolver() view returns (address)',
  'function isClaimable(bytes name) view returns (bool)',
  'function claim(bytes name, address subregistry, address resolver, RRSetWithSignature[] rrs) returns (address parentRegistry, uint256 tokenId)',
  'function disable(bytes name)',
])

/** The TLD Oracle, which assigns TLDs to their operators. It has no fixed address yet. */
export const tldOracleAbi = parseAbi([
  'struct RRSetWithSignature { bytes rrset; bytes sig; }',
  'function ROOT() view returns (address)',
  'function verifier() view returns (address)',
  'function config() view returns (uint32 maxAge, uint32 executionPeriod, uint32 maxPause, address guardian, address council, uint32 minWindow, uint32 maxWindow, uint16 minRate, uint16 maxRate, address predecessor)',
  'function pending(uint256 id) view returns (address operator, bytes32 policy, uint64 ready, bool update)',
  'function assigned(uint256 id) view returns (bool set, uint32 inception, bytes32 policy)',
  'function releasing(uint256 id) view returns (uint8 signal, uint64 ready)',
  'function reclaimReady(uint256 id) view returns (uint64)',
  'function pausedUntil() view returns (uint64)',
  'function propose(string label, RRSetWithSignature[] chain)',
  'function execute(string label, RRSetWithSignature[] chain)',
  'function renew(string label, RRSetWithSignature[] chain)',
])

export const dnssecOracleAbi = parseAbi(['function anchors() view returns (bytes)'])
