import { Cli, z } from 'incur'
import { zeroAddress } from 'viem'
import { encodeFunctionData, getAddress, isAddressEqual, isHex, toHex } from 'viem/utils'
import { namehash } from 'viem/ens'
import {
  addresses,
  ensRegistryAbi,
  nameWrapperAbi,
  permissionedResolverAbi,
  v2RegistryAbi,
  verifiableFactoryAbi,
} from '../lib/contracts.ts'
import {
  globalOptions,
  globalEnv,
  clientFromContext,
  activeV2Deployment,
  activeV2Name,
  validateNameOrTld,
} from '../lib/context.ts'
import { validateName, eth2ldLabel, eth2ldLabelForName } from '../lib/utils.ts'
import {
  ALL_ROLES,
  V2Status,
  computeOwnedResolverAddress,
  defaultOwnedResolverSalt,
  formatSalt,
  getV2ParentRegistryForName,
  v2LabelId,
} from '../lib/v2.ts'
import { encodeV2RecordOperation, parseRecordOperations } from '../lib/records.ts'

export const resolverCommands = Cli.create('resolver', {
  description: 'ENSv2 resolver utilities',
})
  .command('deploy', {
    description:
      'Generate calldata to deploy an OwnedResolver via the ENSv2 VerifiableFactory. The resolver address is determined by (factory, proxyLogic, deployer, salt) and must be deployed from the deployer address. If a resolver already exists at the predicted address, returns alreadyDeployed=true with no transaction needed.',
    hint: 'Omit --name/--records for a blank resolver. Otherwise provide both and a non-empty operation array. ETH uses coin type 60: --records \'[{"type":"address","address":"<owner>","coinType":60}]\'. Other operations match "ens set batch" --data; use it if the resolver already exists.',
    args: z.object({
      deployer: z
        .string()
        .describe(
          'Address that will send the deployment transaction. The resolver address depends on this — sending from a different account produces a different resolver.',
        ),
    }),
    options: globalOptions.merge(
      z.object({
        admin: z
          .string()
          .optional()
          .describe('Admin address granted role bitmap on the resolver (default: deployer)'),
        salt: z
          .string()
          .optional()
          .describe(
            'CREATE2 salt as decimal or 0x hex (default: keccak256(abi.encode(keccak256("OwnedResolver"), admin, 0)))',
          ),
        roleBitmap: z
          .string()
          .optional()
          .describe('Role bitmap granted to the admin as decimal or 0x hex (default: 0x1111…1111)'),
        name: z
          .string()
          .optional()
          .describe('ENS name whose records should be initialized (requires --records)'),
        records: z
          .string()
          .optional()
          .describe('Non-empty JSON array of initial record operations (requires --name)'),
      }),
    ),
    env: globalEnv,
    examples: [
      {
        description: "Deploy a resolver and initialize the owner's ETH address",
        args: { deployer: '0x0000000000000000000000000000000000000001' },
        options: {
          name: 'myname.eth',
          records: `'[{"type":"address","address":"0x0000000000000000000000000000000000000001","coinType":60}]'`,
          chain: 'sepolia',
        },
      },
    ],
    async run(c) {
      const { client, chain } = clientFromContext(c)
      const v2Deployment = await activeV2Deployment(c)
      if (!v2Deployment) {
        throw new Error(`ENSv2 is not active on chain "${chain}"`)
      }

      const deployer = getAddress(c.args.deployer)
      const admin = c.options.admin ? getAddress(c.options.admin) : deployer
      const salt = c.options.salt ? BigInt(c.options.salt) : defaultOwnedResolverSalt(admin)
      const roleBitmap = c.options.roleBitmap ? BigInt(c.options.roleBitmap) : ALL_ROLES
      if ((c.options.name == null) !== (c.options.records == null)) {
        throw new Error('--name and --records must be provided together')
      }
      const recordName = c.options.name == null ? undefined : validateName(c.options.name)
      const recordOperations =
        c.options.records == null ? [] : parseRecordOperations(c.options.records)
      if (c.options.records != null && recordOperations.length === 0) {
        throw new Error('--records must contain at least one record operation')
      }
      const recordNode = recordName == null ? undefined : namehash(recordName)
      const setters =
        recordName == null
          ? []
          : recordOperations.map((operation) => encodeV2RecordOperation(recordName, operation))

      const initializeData = encodeFunctionData({
        abi: permissionedResolverAbi,
        functionName: 'initialize',
        args: [[{ account: admin, roleBitmap }], setters],
      })
      const data = encodeFunctionData({
        abi: verifiableFactoryAbi,
        functionName: 'deployProxy',
        args: [v2Deployment.resolverImplementation, salt, initializeData],
      })
      const proxy = await computeOwnedResolverAddress({
        client,
        factory: v2Deployment.resolverFactory,
        deployer,
        owner: admin,
        salt,
      })

      const code = await client.getCode({ address: proxy.address })
      const alreadyDeployed = isHex(code) && code !== '0x'
      if (alreadyDeployed && recordName != null) {
        throw new Error(
          `Resolver already deployed at ${proxy.address}; initial records can only be applied during deployment. Run "ens set batch ${recordName} --resolver ${proxy.address} --data <records-json>" instead.`,
        )
      }

      return {
        to: v2Deployment.resolverFactory,
        data,
        value: '0',
        resolver: proxy.address,
        alreadyDeployed,
        chain,
        factory: v2Deployment.resolverFactory,
        implementation: v2Deployment.resolverImplementation,
        proxyLogic: proxy.proxyLogic,
        deployer,
        admin,
        ...formatSalt(salt),
        outerSalt: proxy.outerSalt,
        roleBitmap: roleBitmap.toString(),
        roleBitmapHex: toHex(roleBitmap, { size: 32 }),
        recordName,
        recordNode,
        records: recordOperations,
        setters,
        initializeData,
        nextSteps: alreadyDeployed
          ? [
              `Resolver already deployed at ${proxy.address}. No transaction needed.`,
              `Pass it as --resolver ${proxy.address} when registering, migrating, or creating a subname.`,
            ]
          : [
              `1. Broadcast this transaction from ${deployer}`,
              recordName == null
                ? `2. Confirm the resolver is live at ${proxy.address}`
                : `2. Confirm the resolver and initial records for ${recordName} are live at ${proxy.address}`,
              `3. Pass it as --resolver ${proxy.address} when registering, migrating, or creating a subname`,
            ],
      }
    },
  })
  .command('set', {
    description:
      'Generate calldata to change the resolver of an existing ENS name. Auto-routes between the v2 registry, the v1 NameWrapper (for wrapped names), and the v1 ENS registry (for unwrapped names).',
    args: z.object({
      name: z.string().describe('ENS name to update (e.g. myname.eth)'),
    }),
    options: globalOptions.merge(
      z.object({
        resolver: z.string().describe('New resolver address'),
      }),
    ),
    env: globalEnv,
    async run(c) {
      const { client, chain } = clientFromContext(c)
      const name = await validateNameOrTld(c, c.args.name)
      const resolver = getAddress(c.options.resolver)
      const v2 = name.includes('.')
        ? await activeV2Name(c, name)
        : { deployment: await activeV2Deployment(c) }

      if (v2?.deployment) {
        if (eth2ldLabelForName(name) != null && eth2ldLabel(name) == null) {
          throw new Error('ENSv2 resolver set currently only supports 2LD .eth names')
        }
        const { label, parent, registry, missingName } = await getV2ParentRegistryForName({
          client,
          rootRegistry: v2.deployment.rootRegistry,
          name,
        })
        if (isAddressEqual(registry, zeroAddress)) {
          throw new Error(
            `Parent "${parent}" has no ENSv2 subregistry, so "${name}" cannot be updated. Missing subregistry for "${missingName}".`,
          )
        }
        const anyId = v2LabelId(label)

        const { status, latestOwner, tokenId } = await client.readContract({
          address: registry,
          abi: v2RegistryAbi,
          functionName: 'getState',
          args: [anyId],
        })
        if (status !== V2Status.REGISTERED) {
          throw new Error(
            `"${name}" is not registered on the v2 registry (status=${status}).${eth2ldLabel(name) == null ? '' : ' Register it first via ens register.'}`,
          )
        }

        const data = encodeFunctionData({
          abi: v2RegistryAbi,
          functionName: 'setResolver',
          args: [anyId, resolver],
        })

        return {
          to: registry,
          data,
          value: '0',
          name,
          label,
          resolver,
          registry,
          tokenId: tokenId.toString(),
          latestOwner,
          version: 'v2',
          note: 'Transaction must be sent from the name owner or an approved operator.',
        }
      }

      const registryAddress = addresses[chain].registry
      const nameWrapperAddress = addresses[chain].nameWrapper
      const node = namehash(name)

      const registryOwner = await client.readContract({
        address: registryAddress,
        abi: ensRegistryAbi,
        functionName: 'owner',
        args: [node],
      })

      if (registryOwner === zeroAddress) {
        throw new Error(
          `"${name}" has no owner in the ENS registry. A resolver cannot be set on an unowned name.`,
        )
      }

      const wrapped = isAddressEqual(registryOwner, nameWrapperAddress)

      if (wrapped) {
        const wrappedOwner = await client.readContract({
          address: nameWrapperAddress,
          abi: nameWrapperAbi,
          functionName: 'ownerOf',
          args: [BigInt(node)],
        })

        const data = encodeFunctionData({
          abi: nameWrapperAbi,
          functionName: 'setResolver',
          args: [node, resolver],
        })

        return {
          to: nameWrapperAddress,
          data,
          value: '0',
          name,
          node,
          resolver,
          owner: wrappedOwner,
          registryOwner,
          wrapped: true,
          version: 'v1',
          note: 'Name is wrapped — call NameWrapper.setResolver. Transaction must be sent from the wrapped owner (or an approved operator).',
        }
      }

      const data = encodeFunctionData({
        abi: ensRegistryAbi,
        functionName: 'setResolver',
        args: [node, resolver],
      })

      return {
        to: registryAddress,
        data,
        value: '0',
        name,
        node,
        resolver,
        owner: registryOwner,
        wrapped: false,
        version: 'v1',
        note: 'Transaction must be sent from the registry owner (or an approved operator).',
      }
    },
  })
