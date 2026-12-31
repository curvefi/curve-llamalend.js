import type { Call } from "@curvefi/ethcall";
import type { IDict, TAmount } from "../../../interfaces.js";
import type { Llamalend } from "../../../llamalend.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {_getUserCollateralCrvUsd, _getUserCollateralCrvUsdFull} from "../../../external-api.js";
import {
    _getAddress,
    BN,
    formatUnits,
} from "../../../utils.js";

export class UserPositionModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    public async userLoanExists(address = ""): Promise<boolean> {
        address = _getAddress.call(this.llamalend, address);
        return await this.llamalend.contracts[this.market.controller].contract.loan_exists(address, this.llamalend.constantOptions);
    }

    public async userDebt(address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const debt = await this.llamalend.contracts[this.market.controller].contract.debt(address, this.llamalend.constantOptions);

        return formatUnits(debt);
    }

    public async userHealth(full = true, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        let _health = await this.llamalend.contracts[this.market.controller].contract.health(address, full, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    protected _extraHealthCalls(address: string): Call[] {
        return [this.llamalend.contracts[this.market.controller].multicallContract.extra_health(address)];
    }

    public async userDiscounts(address = ""): Promise<{ loanDiscount: string, liquidationDiscount: string }> {
        address = _getAddress.call(this.llamalend, address);
        const controller = this.llamalend.contracts[this.market.controller].multicallContract;
        const [_loanDiscount, _liquidationDiscount, _extraHealth = BigInt(0)] = await this.llamalend.multicallProvider.all([
            controller.loan_discount(),
            controller.liquidation_discounts(address),
            ...this._extraHealthCalls(address),
        ]) as bigint[];

        return {
            loanDiscount: formatUnits((_loanDiscount + _extraHealth) * BigInt(100)),
            liquidationDiscount: formatUnits(_liquidationDiscount * BigInt(100)),
        };
    }

    public async userBandsBigInt(address = ""): Promise<[bigint, bigint]> {
        address = _getAddress.call(this.llamalend, address);
        const [_n1, _n2] = await this.llamalend.contracts[this.market.address].contract.read_user_tick_numbers(address, this.llamalend.constantOptions) as bigint[];

        return [_n2, _n1];
    }

    public async userBands(address = ""): Promise<number[]> {
        return (await this.userBandsBigInt(address)).map(Number);
    }

    public async userRange(address = ""): Promise<number> {
        const [n2, n1] = await this.userBands(address);
        if (n1 == n2) return 0;
        return n2 - n1 + 1;
    }

    public async userPrices(address = ""): Promise<string[]> {
        address = _getAddress.call(this.llamalend, address);
        const _prices = await this.llamalend.contracts[this.market.controller].contract.user_prices(address, this.llamalend.constantOptions) as bigint[];

        return _prices.map((_p) =>formatUnits(_p)).reverse();
    }

    public async userStateBigInt(address = ""): Promise<{ _collateral: bigint, _stablecoin: bigint, _debt: bigint, _N: bigint }> {
        address = _getAddress.call(this.llamalend, address);
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const [_collateral, _stablecoin, _debt, _N] = await contract.user_state(address, this.llamalend.constantOptions) as bigint[];

        return { _collateral, _stablecoin, _debt, _N }
    }

    public async userState(address = ""): Promise<{ collateral: string, stablecoin: string, debt: string, N: string, isSoftLiquidation: boolean }> {
        const { _collateral, _stablecoin, _debt, _N } = await this.userStateBigInt(address);

        return {
            collateral: formatUnits(_collateral, this.market.collateralDecimals),
            stablecoin: formatUnits(_stablecoin),
            debt: formatUnits(_debt),
            N: formatUnits(_N, 0),
            isSoftLiquidation: !!_debt && !!_stablecoin,
        };
    }

    public async userLoss(userAddress = ""): Promise<{ deposited_collateral: string, current_collateral_estimation: string, loss: string, loss_pct: string }> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const [deposited_collateral, _current_collateral_estimation] = await Promise.all([
            _getUserCollateralCrvUsd(this.llamalend.constants.NETWORK_NAME, this.market.controller, userAddress),
            this.llamalend.contracts[this.market.address].contract.get_y_up(userAddress),
        ]);
        const current_collateral_estimation = formatUnits(_current_collateral_estimation, this.market.collateralDecimals);

        if (BN(deposited_collateral).lte(0)) {
            return {
                deposited_collateral,
                current_collateral_estimation,
                loss: "0.0",
                loss_pct: "0.0",
            };
        }
        const loss = BN(deposited_collateral).minus(current_collateral_estimation).toString()
        const loss_pct = BN(loss).div(deposited_collateral).times(100).toString();

        return {
            deposited_collateral,
            current_collateral_estimation,
            loss,
            loss_pct,
        };
    }

    public async userBandsBalances(address = ""): Promise<IDict<{ stablecoin: string, collateral: string }>> {
        const [n2, n1] = await this.userBands(address);
        if (n1 == 0 && n2 == 0) return {};

        address = _getAddress.call(this.llamalend, address);
        const contract = this.llamalend.contracts[this.market.address].contract;
        const [_stablecoins, _collaterals] = await contract.get_xy(address, this.llamalend.constantOptions) as [bigint[], bigint[]];

        const res: IDict<{ stablecoin: string, collateral: string }> = {};
        for (let i = n1; i <= n2; i++) {
            res[i] = {
                stablecoin: formatUnits(_stablecoins[i - n1], 18),
                collateral: formatUnits(_collaterals[i - n1], this.market.collateralDecimals),
            };
        }

        return res
    }

    public async getCurrentLeverageParams(userAddress: string): Promise<{ stateCollateral: string, totalDepositFromUser: TAmount }> {
        const [userCollateralData, { collateral: stateCollateral }] = await Promise.all([
            _getUserCollateralCrvUsdFull(this.llamalend.constants.NETWORK_NAME, this.market.controller, userAddress),
            this.userState(userAddress),
        ]);

        return {
            stateCollateral,
            totalDepositFromUser: userCollateralData.total_deposit_from_user_precise ?? userCollateralData.total_deposit_precise,
        };
    }

    public async currentLeverage(userAddress = ''): Promise<string> {
        userAddress = _getAddress.call(this.llamalend, userAddress);
        const { stateCollateral, totalDepositFromUser } = await this.getCurrentLeverageParams(userAddress);

        return BN(stateCollateral).div(totalDepositFromUser).toString();
    }

    public async currentPnL(userAddress = ''): Promise<Record<string, string>> {
        userAddress = _getAddress.call(this.llamalend, userAddress);

        const [[_collateral, _stablecoin, _debt], _oraclePrice] = await this.llamalend.multicallProvider.all([
            this.llamalend.contracts[this.market.controller].multicallContract.user_state(userAddress),
            this.llamalend.contracts[this.market.address].multicallContract.price_oracle(),
        ]) as [bigint[], bigint];

        const userCollateral = await _getUserCollateralCrvUsdFull(this.llamalend.constants.NETWORK_NAME, this.market.controller, userAddress);
        const totalDepositUsdValueFull = userCollateral.total_deposit_usd_value;
        const totalDepositUsdValueUser = userCollateral.total_deposit_from_user_usd_value ?? userCollateral.total_deposit_usd_value;
        const totalBorrowed = userCollateral.total_borrowed;

        const collateralValueUsd = BN(formatUnits(_collateral, this.market.collateralDecimals)).times(formatUnits(_oraclePrice));
        const repaidDebt = BN(totalBorrowed).minus(formatUnits(_debt));

        const currentPosition = collateralValueUsd.plus(formatUnits(_stablecoin)).plus(repaidDebt);
        const currentProfit = currentPosition.minus(totalDepositUsdValueFull);
        const percentage = currentProfit.div(totalDepositUsdValueUser).times(100);

        return {
            currentPosition: currentPosition.toString(),
            deposited: totalDepositUsdValueUser.toString(),
            currentProfit: currentProfit.toString(),
            percentage: percentage.toString(),
        };
    }
}
