// Where a visitor can check something on a page that is not ours.
export const NETWORKS = { testnet: 'Stellar testnet', futurenet: 'Stellar Futurenet', 'base-sepolia': 'Base Sepolia' };

/** `kind` is tx, account or contract. Base calls an account an address. */
export const page = (network, kind, id) => {
  if (!NETWORKS[network]) throw new Error(`Unknown network: ${network}`);
  return network === 'base-sepolia'
    ? `https://sepolia.basescan.org/${kind === 'account' ? 'address' : kind}/0x${id.replace(/^0x/, '')}`
    : `https://stellar.expert/explorer/${network}/${kind}/${id}`;
};

export const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;
