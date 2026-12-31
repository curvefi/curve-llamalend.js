# Migration Guide: Mint Markets

This guide is for developers who use mint markets and migrate from **version 2.X.X → 3.X.X**.
Lend markets did not change.

Mint markets are getting a second generation of contracts (`MintController.vy`). To support both generations,
`MintMarketTemplate` now has a `version` and the same kind of modules as `LendMarketTemplate`:

- `v1` — all the markets which exist now;
- `v2` — markets with the new controller. They are not deployed yet, see [Not available yet](#not-available-yet).

Both versions have the same namespaces and methods.

## What to do

1. Pass `version: 'v1'` in the data for `getMintMarketByData`. See [Getting a market](#getting-a-market).
2. Move the calls to the new namespaces. See [Methods](#methods).
3. Pass an object to `repay`, `repayBands`, `repayPrices`, `repayHealth` and `estimateGas.repay`. See [Repay arguments](#repay-arguments).

After that v1 markets work as before: the same transactions, approvals and results.
The only differences are listed in [What is different on v1](#what-is-different-on-v1).

```ts
// Before
const market = llamalend.getMintMarket('wsteth');
if (await market.loanExists()) await market.repay(1000);
else await market.createLoan(1, 1000, 10);

// After
const market = llamalend.getMintMarket('wsteth');
if (await market.userPosition.userLoanExists()) await market.loan.repay({ debt: 1000 });
else await market.loan.createLoan(1, 1000, 10);
```

---

## Getting a market

`ILlamma`, the data for `getMintMarketByData`, has a new required field:

```ts
const market = llamalend.getMintMarketByData('wsteth', {
    version: 'v1', // 🆕
    amm_address: '0x37417b2238aa52d0dd2d6252d989e728e8f706e4',
    controller_address: '0x100daa78fc509db39ef7d04de0c1abd299f4c6ce',
    // the rest did not change
});
```

If `version` is missing at runtime, the market is `v1`.

### Loading by version

`fetchMintMarkets()` loads the markets of one version, like `lendMarkets.fetchMarkets()`. The default is `v1`,
so existing calls load the same markets as before.

```ts
await llamalend.mintMarkets.fetchMintMarkets(); // the same as { useApi: true, version: 'v1' }
await llamalend.mintMarkets.fetchMintMarkets({ version: 'v2' });

llamalend.mintMarkets.getMarketList({ version: 'v1' }); // ['sfrxeth', 'wsteth', 'wbtc', ...]
llamalend.mintMarkets.getMarketList({ version: 'v2' }); // [] until v2 markets are deployed
llamalend.mintMarkets.getMarketList();                  // both
```

Both versions are in the same factory. All the markets which exist now are v1, every new market is v2 and will appear
in the list without an update of the library. Ids of v1 markets did not change, ids of v2 markets end with `-v2`, e.g. `wsteth-v2`.

`totalSupply()` counts the loaded markets, so load both versions before calling it once v2 markets are deployed.

### Market type

`getMintMarket()` returns `MintMarketTemplate<'v1'> | MintMarketTemplate<'v2'>`. Everything common works without a check.
Check `market.version` to use what only one version has:

```ts
if (market.version === 'v2') {
    await market.loan.repay({ debt: 1000, shrink: true });
}
```

---

## Methods

| Module                                                                                  | Changes |
|-----------------------------------------------------------------------------------------|---------|
| `market.prices`, `market.amm`, `market.userPosition`, `market.loan`                     | New namespaces for the methods which were on the market itself |
| `market.stats`                                                                          | `oracleAddress` moved here, the rest did not change |
| `market.wallet`, `market.leverage`, `market.leverageV2`, `market.leverageZapV2`, `market.deleverage` | No |
| Market fields (`id`, `address`, `controller`, `coins`, …), `getZapAddress()`            | No, `version` was added |

| Icon | Meaning |
|------|---------|
| ⚠️ | The method moved to a namespace, its arguments are the same |
| 🚨 | The method moved and has another name |
| 📝 | The method moved and has other arguments |

### `market.prices`

| Old method                 | New method                        | Change |
|----------------------------|-----------------------------------|--------|
| `market.oraclePrice()`     | `market.prices.oraclePrice()`     | ⚠️ |
| `market.oraclePriceBand()` | `market.prices.oraclePriceBand()` | ⚠️ |
| `market.price()`           | `market.prices.price()`           | ⚠️ |
| `market.basePrice()`       | `market.prices.basePrice()`       | ⚠️ |
| `market.calcTickPrice()`   | `market.prices.calcTickPrice()`   | ⚠️ |
| `market.calcBandPrices()`  | `market.prices.calcBandPrices()`  | ⚠️ |
| `market.calcRangePct()`    | `market.prices.calcRangePct()`    | ⚠️ |

### `market.amm`

| Old method                         | New method                             | Change |
|------------------------------------|----------------------------------------|--------|
| `market.estimateGas.swapApprove()` | `market.amm.estimateGas.swapApprove()` | ⚠️ |
| `market.estimateGas.swap()`        | `market.amm.estimateGas.swap()`        | ⚠️ |
| `market.maxSwappable()`            | `market.amm.maxSwappable()`            | ⚠️ |
| `market.swapExpected()`            | `market.amm.swapExpected()`            | ⚠️ |
| `market.swapRequired()`            | `market.amm.swapRequired()`            | ⚠️ |
| `market.swapPriceImpact()`         | `market.amm.swapPriceImpact()`         | ⚠️ |
| `market.swapIsApproved()`          | `market.amm.swapIsApproved()`          | ⚠️ |
| `market.swapApprove()`             | `market.amm.swapApprove()`             | ⚠️ |
| `market.swap()`                    | `market.amm.swap()`                    | ⚠️ |

### `market.userPosition`

| Old method                   | New method                                | Change |
|------------------------------|-------------------------------------------|--------|
| `market.loanExists()`        | `market.userPosition.userLoanExists()`    | 🚨 |
| `market.userDebt()`          | `market.userPosition.userDebt()`          | ⚠️ |
| `market.userHealth()`        | `market.userPosition.userHealth()`        | ⚠️ |
| `market.userDiscounts()`     | `market.userPosition.userDiscounts()`     | ⚠️ |
| `market.userBands()`         | `market.userPosition.userBands()`         | ⚠️ |
| `market.userRange()`         | `market.userPosition.userRange()`         | ⚠️ |
| `market.userPrices()`        | `market.userPosition.userPrices()`        | ⚠️ |
| `market.userState()`         | `market.userPosition.userState()`         | ⚠️ |
| `market.userLoss()`          | `market.userPosition.userLoss()`          | ⚠️ |
| `market.userBandsBalances()` | `market.userPosition.userBandsBalances()` | ⚠️ |
| `market.currentLeverage()`   | `market.userPosition.currentLeverage()`   | ⚠️ |
| `market.currentPnL()`        | `market.userPosition.currentPnL()`        | ⚠️ |

### `market.stats`

| Old method               | New method                     | Change |
|--------------------------|--------------------------------|--------|
| `market.oracleAddress()` | `market.stats.oracleAddress()` | ⚠️ |

### `market.loan`

#### Create loan

| Old method                               | New method                                    | Change |
|------------------------------------------|-----------------------------------------------|--------|
| `market.createLoanMaxRecv()`             | `market.loan.createLoanMaxRecv()`             | ⚠️ |
| `market.createLoanMaxRecvAllRanges()`    | `market.loan.createLoanMaxRecvAllRanges()`    | ⚠️ |
| `market.getMaxRange()`                   | `market.loan.getMaxRange()`                   | ⚠️ |
| `market.createLoanBands()`               | `market.loan.createLoanBands()`               | ⚠️ |
| `market.createLoanBandsAllRanges()`      | `market.loan.createLoanBandsAllRanges()`      | ⚠️ |
| `market.createLoanPrices()`              | `market.loan.createLoanPrices()`              | ⚠️ |
| `market.createLoanPricesAllRanges()`     | `market.loan.createLoanPricesAllRanges()`     | ⚠️ |
| `market.createLoanHealth()`              | `market.loan.createLoanHealth()`              | ⚠️ |
| `market.createLoanIsApproved()`          | `market.loan.createLoanIsApproved()`          | ⚠️ |
| `market.createLoanApprove()`             | `market.loan.createLoanApprove()`             | ⚠️ |
| `market.createLoan()`                    | `market.loan.createLoan()`                    | ⚠️ |
| `market.estimateGas.createLoanApprove()` | `market.loan.estimateGas.createLoanApprove()` | ⚠️ |
| `market.estimateGas.createLoan()`        | `market.loan.estimateGas.createLoan()`        | ⚠️ |

#### Borrow more

| Old method                               | New method                                    | Change |
|------------------------------------------|-----------------------------------------------|--------|
| `market.borrowMoreMaxRecv()`             | `market.loan.borrowMoreMaxRecv()`             | ⚠️ |
| `market.borrowMoreBands()`               | `market.loan.borrowMoreBands()`               | ⚠️ |
| `market.borrowMorePrices()`              | `market.loan.borrowMorePrices()`              | ⚠️ |
| `market.borrowMoreHealth()`              | `market.loan.borrowMoreHealth()`              | ⚠️ |
| `market.borrowMoreIsApproved()`          | `market.loan.borrowMoreIsApproved()`          | ⚠️ |
| `market.borrowMoreApprove()`             | `market.loan.borrowMoreApprove()`             | ⚠️ |
| `market.borrowMore()`                    | `market.loan.borrowMore()`                    | ⚠️ |
| `market.borrowMoreFutureLeverage()`      | `market.loan.borrowMoreFutureLeverage()`      | ⚠️ |
| `market.estimateGas.borrowMoreApprove()` | `market.loan.estimateGas.borrowMoreApprove()` | ⚠️ |
| `market.estimateGas.borrowMore()`        | `market.loan.estimateGas.borrowMore()`        | ⚠️ |

#### Add collateral

| Old method                                  | New method                                       | Change |
|---------------------------------------------|--------------------------------------------------|--------|
| `market.addCollateralBands()`               | `market.loan.addCollateralBands()`               | ⚠️ |
| `market.addCollateralPrices()`              | `market.loan.addCollateralPrices()`              | ⚠️ |
| `market.addCollateralHealth()`              | `market.loan.addCollateralHealth()`              | ⚠️ |
| `market.addCollateralIsApproved()`          | `market.loan.addCollateralIsApproved()`          | ⚠️ |
| `market.addCollateralApprove()`             | `market.loan.addCollateralApprove()`             | ⚠️ |
| `market.addCollateral()`                    | `market.loan.addCollateral()`                    | ⚠️ |
| `market.addCollateralFutureLeverage()`      | `market.loan.addCollateralFutureLeverage()`      | ⚠️ |
| `market.estimateGas.addCollateralApprove()` | `market.loan.estimateGas.addCollateralApprove()` | ⚠️ |
| `market.estimateGas.addCollateral()`        | `market.loan.estimateGas.addCollateral()`        | ⚠️ |

#### Remove collateral

| Old method                                | New method                                     | Change |
|-------------------------------------------|------------------------------------------------|--------|
| `market.maxRemovable()`                   | `market.loan.maxRemovable()`                   | ⚠️ |
| `market.removeCollateralBands()`          | `market.loan.removeCollateralBands()`          | ⚠️ |
| `market.removeCollateralPrices()`         | `market.loan.removeCollateralPrices()`         | ⚠️ |
| `market.removeCollateralHealth()`         | `market.loan.removeCollateralHealth()`         | ⚠️ |
| `market.removeCollateral()`               | `market.loan.removeCollateral()`               | ⚠️ |
| `market.removeCollateralFutureLeverage()` | `market.loan.removeCollateralFutureLeverage()` | ⚠️ |
| `market.removeCollateralEstimateGas()`    | `market.loan.estimateGas.removeCollateral()`   | 🚨 |

#### Repay

| Old method                          | New method                               | Change |
|-------------------------------------|------------------------------------------|--------|
| `market.repayBands()`               | `market.loan.repayBands()`               | 📝 |
| `market.repayPrices()`              | `market.loan.repayPrices()`              | 📝 |
| `market.repayIsApproved()`          | `market.loan.repayIsApproved()`          | ⚠️ |
| `market.repayApprove()`             | `market.loan.repayApprove()`             | ⚠️ |
| `market.repayHealth()`              | `market.loan.repayHealth()`              | 📝 |
| `market.repay()`                    | `market.loan.repay()`                    | 📝 |
| `market.repayFutureLeverage()`      | `market.loan.repayFutureLeverage()`      | ⚠️ |
| `market.estimateGas.repayApprove()` | `market.loan.estimateGas.repayApprove()` | ⚠️ |
| `market.estimateGas.repay()`        | `market.loan.estimateGas.repay()`        | 📝 |

#### Full repay

| Old method                              | New method                                   | Change |
|-----------------------------------------|----------------------------------------------|--------|
| `market.fullRepayIsApproved()`          | `market.loan.fullRepayIsApproved()`          | ⚠️ |
| `market.fullRepayApprove()`             | `market.loan.fullRepayApprove()`             | ⚠️ |
| `market.fullRepay()`                    | `market.loan.fullRepay()`                    | ⚠️ |
| `market.estimateGas.fullRepayApprove()` | `market.loan.estimateGas.fullRepayApprove()` | ⚠️ |
| `market.estimateGas.fullRepay()`        | `market.loan.estimateGas.fullRepay()`        | ⚠️ |

#### Liquidate and self-liquidate

| Old method                                  | New method                                       | Change |
|---------------------------------------------|--------------------------------------------------|--------|
| `market.tokensToLiquidate()`                | `market.loan.tokensToLiquidate()`                | ⚠️ |
| `market.liquidateIsApproved()`              | `market.loan.liquidateIsApproved()`              | ⚠️ |
| `market.liquidateApprove()`                 | `market.loan.liquidateApprove()`                 | ⚠️ |
| `market.liquidate()`                        | `market.loan.liquidate()`                        | ⚠️ |
| `market.selfLiquidateIsApproved()`          | `market.loan.selfLiquidateIsApproved()`          | ⚠️ |
| `market.selfLiquidateApprove()`             | `market.loan.selfLiquidateApprove()`             | ⚠️ |
| `market.selfLiquidate()`                    | `market.loan.selfLiquidate()`                    | ⚠️ |
| `market.estimateGas.liquidateApprove()`     | `market.loan.estimateGas.liquidateApprove()`     | ⚠️ |
| `market.estimateGas.liquidate()`            | `market.loan.estimateGas.liquidate()`            | ⚠️ |
| `market.estimateGas.selfLiquidateApprove()` | `market.loan.estimateGas.selfLiquidateApprove()` | ⚠️ |
| `market.estimateGas.selfLiquidate()`        | `market.loan.estimateGas.selfLiquidate()`        | ⚠️ |

---

## Repay arguments

| Old arguments                          | New arguments                                       |
|----------------------------------------|-----------------------------------------------------|
| `repayBands(debt, address)`            | `loan.repayBands({ debt, address })`                |
| `repayPrices(debt, address)`           | `loan.repayPrices({ debt, address })`               |
| `repayHealth(debt, full, address)`     | `loan.repayHealth({ debt, full, address })`         |
| `repay(debt, address, isMax)`          | `loan.repay({ debt, address, isMax })`              |
| `estimateGas.repay(debt, address)`     | `loan.estimateGas.repay({ debt, address })`         |

Only `debt` is required. With the old arguments these methods throw before anything is sent.
`repayIsApproved(debt)`, `repayApprove(debt, isMax)`, `repayFutureLeverage(debt, userAddress)` and `fullRepay(address, isMax)`
still take separate arguments.

---

## What is different on v1

Results which were wrong and are fixed, for collateral with 8 decimals (WBTC, cbBTC, LBTC):

- `amm.swapExpected()`, `amm.swapRequired()` and `amm.swapPriceImpact()` used the decimals of the wrong coin for swaps
  from collateral to crvUSD (`i = 1`, `j = 0`);
- `stats.bandBalances()` returned the collateral multiplied by 10^10.

Other differences:

- `userPosition.userState()` also returns `N`, the number of bands.
- `loan.borrowMoreMaxRecv()` and `loan.maxRemovable()` throw `Loan for <address> does not exist` when there is no loan,
  not the error of the contract.
- On weETH, cbBTC and LBTC, which have never supported the `leverage` namespace, its methods throw
  `There is no leverage for <id> market`, not a technical error.
- On the markets without leverage `loan.borrowMoreFutureLeverage()` and `loan.repayFutureLeverage()` throw
  `This market does not support leverage`, without the name of the method.

---

## New methods

| Method                                                                     | v1       | v2 |
|----------------------------------------------------------------------------|----------|----|
| `loan.calcPartialFrac()`, `loan.partialSelfLiquidate*()`                   | ✅       | ✅ |
| `loan.isRepayWithShrinkAvailable()`                                        | `false`  | ✅ |
| `loan.tokensToShrink()`                                                    | throws   | ✅ |
| `userPosition.userStateBigInt()`, `userPosition.userBandsBigInt()`         | ✅       | ✅ |

### Partial self-liquidation

```ts
// How much of the loan can be liquidated with 100 crvUSD from the wallet
const partialFrac = await market.loan.calcPartialFrac(100);
// { frac: '331638083590478712', fracDecimal: '0.33163808359047871229', amount: '100' }
await market.loan.partialSelfLiquidateIsApproved(partialFrac);
// false
await market.loan.partialSelfLiquidateApprove(partialFrac);
await market.loan.partialSelfLiquidate(partialFrac, 0.1); // slippage = 0.1 %
```

### Repay with shrink (v2 only)

A v2 position in soft liquidation can be repaid with `shrink`: the converted bands are cut off, and the crvUSD they hold
is spent on the debt. `repay`, `repayBands`, `repayPrices`, `repayHealth` and `estimateGas.repay` take `shrink`.

```ts
if (market.version === 'v2' && await market.loan.isRepayWithShrinkAvailable()) {
    const debt = await market.loan.tokensToShrink(); // how much is needed from the wallet, can be '0.0'
    await market.loan.repayBands({ debt, shrink: true });
    await market.loan.repayHealth({ debt, shrink: true });
    await market.loan.repay({ debt, shrink: true });
}
```

On v1 `shrink: true` throws.

---

## Differences between v1 and v2

- **ETH.** v2 markets take WETH, not ETH: the id is `weth-v2` and `collateral` is the address of WETH.
- **Leverage.** `leverage`, `leverageV2` and `deleverage` are for v1 only and do not work on v2. `leverageZapV2` is for both,
  `leverageZapV2.hasLeverage()` tells whether it is available.
- **Zap approval.** `leverageZapV2.setControllerApproval()` is needed once per user on v2, as on weETH, cbBTC and LBTC now.
- **Admin fee.** `stats.parameters().admin_fee` is always `0.0` on v2, its AMM has no such fee.

## Not available yet

There are no v2 mint markets on chain yet, so their list is empty. Until the leverage zap for them is deployed and its address is set
in the library, `leverageZapV2.hasLeverage()` returns `false` on v2.
