import { type Address } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';

export type NetworkKey = 'bscTestnet' | 'bscMainnet';

export interface CuratedBep20 {
  symbol: string;
  name: string;
  address: Address;
  decimals: number;
}

export interface BnbNetworkConfig {
  key: NetworkKey;
  chainId: number;
  name: string;
  shortName: string;
  nativeSymbol: string;
  rpcUrl: string;
  fallbackRpcUrls: string[];
  rpcHost: string;
  explorerUrl: string;
  readOnly: boolean;
  chain: typeof bscTestnet | typeof bsc;
  tokens: CuratedBep20[];
}

export const BNB_NETWORKS: Record<NetworkKey, BnbNetworkConfig> = {
  bscTestnet: {
    key: 'bscTestnet',
    chainId: 97,
    name: 'BNB Smart Chain Testnet',
    shortName: 'BSC Testnet',
    nativeSymbol: 'tBNB',
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org',
    fallbackRpcUrls: [
      'https://bsc-testnet-rpc.publicnode.com',
      'https://bsc-testnet.drpc.org',
    ],
    rpcHost: 'bsc-testnet-dataseed.bnbchain.org',
    explorerUrl: 'https://testnet.bscscan.com',
    readOnly: false,
    chain: bscTestnet,
    tokens: [
      {
        symbol: 'USDC',
        name: 'USDCMock (BSC Testnet)',
        address: '0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc',
        decimals: 6,
      },
      {
        symbol: 'WBNB',
        name: 'Wrapped BNB (Testnet)',
        address: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd',
        decimals: 18,
      },
    ],
  },
  bscMainnet: {
    key: 'bscMainnet',
    chainId: 56,
    name: 'BNB Smart Chain Mainnet',
    shortName: 'BSC Mainnet (Read-Only)',
    nativeSymbol: 'BNB',
    rpcUrl: 'https://bsc-dataseed.bnbchain.org',
    fallbackRpcUrls: ['https://bsc-rpc.publicnode.com'],
    rpcHost: 'bsc-dataseed.bnbchain.org',
    explorerUrl: 'https://bscscan.com',
    readOnly: true,
    chain: bsc,
    tokens: [
      {
        symbol: 'USDT',
        name: 'Tether USD (BEP-20)',
        address: '0x55d398326f99059fF775485246999027B3197955',
        decimals: 18,
      },
      {
        symbol: 'WBNB',
        name: 'Wrapped BNB',
        address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
        decimals: 18,
      },
    ],
  },
};

export const ROUTED_RPC_HOSTS = [
  'bsc-testnet-dataseed.bnbchain.org',
  'bsc-testnet-rpc.publicnode.com',
  'bsc-testnet.drpc.org',
  'bsc-dataseed.bnbchain.org',
  'bsc-rpc.publicnode.com',
  'data-seed-prebsc-1-s1.bnbchain.org',
];

export const BEP20_ABI = [
  {
    type: 'function',
    name: 'name',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
    ],
    outputs: [{ type: 'bool' }],
  },
] as const;

export const ECHO_SERVICES = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://checkip.amazonaws.com',
] as const;
