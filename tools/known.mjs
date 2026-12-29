// Contract code that we have looked at, by hash. Anybody can write a contract
// that answers like a bridge with a tiny limit. So limits are only believed when
// they come from code on this list. Everything else is "we cannot tell".
//
// The mainnet hashes were read on 29 Dec 2026 from the contracts that are named
// next to them. We know what this code is used for. We did not audit it.
export const KNOWN = {
  // This repository. `npm test` compares it with artifacts/drawbridge.wasm.
  'ceafd7c67b663f1d2f654d314d26b7657555d024d2f5f9e97c5d4f064edded50': 'Drawbridge',
  'c5ae4c42385931e52caecd6061ffcfdeda189655f2f4062bddcfada20d77df15': 'Demo bridge',
  // Admins of classic assets
  aba81900bc82d24a6f5b66a6fee775bc51543f91dc89e824bd96ffcf3879dba1: 'Circle, admin of USDC and EURC',
  ae68869840391da72e9db3e07a5c3271a645b67101c0ef097ba9604f07823ad0: 'Paxos, admin of PYUSD',
  fb3b52caecc69149fa8e7b5b7f031bbdf1feae5df01987eb1643cc58e896d323: 'LayerZero role manager, admin of CETES, USTRY and TESOURO',
  '1e5c228ae575c63b17e6988094079d3d595a9abfa76668039c99a989a0e2384a': 'LayerZero role manager, admin of USDY',
  '82aebc69ff8398deaf4ce031bb7624af949ade992c4cbe890655735cda0d2cda': 'LayerZero role manager, admin of USDT0',
  a9f2eeb74b239390f7713bd70e875e6ee7da81f53f9a1d64ad427b2bfd73e719: 'LayerZero role manager, admin of USDE',
  // LayerZero bridges
  '7978a6dbc1e776ec8e3e6c0feae9925435528a887a9795024d0aa176060ccd93': 'LayerZero bridge of CETES, USTRY and TESOURO',
  b4c2c0592b7874202fdb88d2b5baa3972b4ee5be298eea3e37582d09af77c72e: 'LayerZero bridge of USDY',
  c1e1fce3259166b6bc17ff0085319bb7a312cb4d4ab1dded98e60ae32a43a7ca: 'LayerZero bridge of USDT0',
  '1ee6d3eafaf2b10699e884685960b23ef0e3f0095d6588a9e54a933ecb2e9781': 'LayerZero bridge of PYUSD',
  c67e48396e92a65bbf90695e934ccf14f7cef9b6dd522400b6249bfd636edb23: 'LayerZero bridge of USDE',
  // Tokens
  f11078394fd06b3992b4274611a7c47809707bdce61254cffa6dd40fcaad364f: 'Solv token, used by SolvBTC and xSolvBTC',
  '71648e1b8ee1231ea03c096257ed3c6d55478effbfab77b8e587a5139ab84cbe': 'Axelar interchain token, used by USDC.axl',
};

/**
 * Creates every Drawbridge and remembers which ones it created. The hash of the
 * code is not enough: settings could have been written into a contract before it
 * got that code. Nothing runs on mainnet, so there is no foundry there.
 */
export const FOUNDRY = {
  testnet: 'CDEOP6TZJQU25LSEITJCM2GVUMHUZUIK6ULM6KBREETOKEWJLLOLW7V6',
};
