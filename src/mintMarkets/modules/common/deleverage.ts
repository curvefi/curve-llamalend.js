import memoize from "memoizee";
import type { TGas, TAmount } from "../../../interfaces.js";
import type { Llamalend } from "../../../llamalend.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {
    _getAddress,
    parseUnits,
    BN,
    toBN,
    fromBN,
    formatUnits,
    smartNumber,
    _mulBy1_3,
    DIGas,
} from "../../../utils.js";
import { ZAP_ROUTES_COUNT, getBestRouteIdx } from "./zapRoutes.js";

export class DeleverageModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    private _checkDeleverageZap(): void {
        if (this.market.deleverageZap === this.llamalend.constants.ZERO_ADDRESS) throw Error(`There is no deleverage for ${this.market.id} market`)
    }

    public deleverageRepayStablecoins = memoize( async (collateral: TAmount): Promise<{ stablecoins: string, routeIdx: number }> => {
        this._checkDeleverageZap();
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const calls = [];
        for (let i = 0; i < ZAP_ROUTES_COUNT; i++) {
            calls.push(this.llamalend.contracts[this.market.deleverageZap].multicallContract.get_stablecoins(_collateral, i));
        }
        const _stablecoins_arr: bigint[] = await this.llamalend.multicallProvider.all(calls);
        const routeIdx = getBestRouteIdx(_stablecoins_arr);
        const stablecoins = formatUnits(_stablecoins_arr[routeIdx]);

        return { stablecoins, routeIdx };
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000,
    });

    public async deleverageGetRouteName(routeIdx: number): Promise<string> {
        this._checkDeleverageZap();
        return await this.llamalend.contracts[this.market.deleverageZap].contract.route_names(routeIdx);
    }

    public async deleverageIsFullRepayment(deleverageCollateral: TAmount, address = ""): Promise<boolean> {
        address = _getAddress.call(this.llamalend, address);
        const { stablecoin, debt } = await this.market.userPosition.userState(address);
        const { stablecoins: deleverageStablecoins } = await this.deleverageRepayStablecoins(deleverageCollateral);

        return BN(stablecoin).plus(deleverageStablecoins).gt(debt);
    }

    public async deleverageIsAvailable(deleverageCollateral: TAmount, address = ""): Promise<boolean> {
        if (this.market.deleverageZap === this.llamalend.constants.ZERO_ADDRESS) return false;

        address = _getAddress.call(this.llamalend, address);
        const { collateral, stablecoin, debt } = await this.market.userPosition.userState(address);
        if (BN(debt).eq(0)) return false;
        if (BN(deleverageCollateral).gt(collateral)) return false;
        if (BN(stablecoin).gt(0)) return await this.deleverageIsFullRepayment(deleverageCollateral, address);

        return true;
    }

    private _deleverageRepayBands = memoize( async (collateral: TAmount, address: string): Promise<[bigint, bigint]> => {
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.deleverageIsAvailable(collateral, address))) return [parseUnits(0, 0), parseUnits(0, 0)];
        const { routeIdx } = await this.deleverageRepayStablecoins(collateral);
        const { _debt: _currentDebt } = await this.market.userPosition.userStateBigInt(address);
        if (_currentDebt === BigInt(0)) throw Error(`Loan for ${address} does not exist`);

        const N = await this.market.userPosition.userRange(address);
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        let _n1 = parseUnits(0, 0);
        let _n2 = parseUnits(0, 0);
        try {
            _n1 = await this.llamalend.contracts[this.market.deleverageZap].contract.calculate_debt_n1(_collateral, routeIdx, address);
            _n2 = _n1 + BigInt(N - 1);
        } catch {
            console.log("Full repayment");
        }

        return [_n2, _n1];
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000,
    });

    public async deleverageRepayBands(collateral: TAmount, address = ""): Promise<[number, number]> {
        this._checkDeleverageZap();
        const [_n2, _n1] = await this._deleverageRepayBands(collateral, address);

        return [Number(_n2), Number(_n1)];
    }

    public async deleverageRepayPrices(debt: TAmount, address = ""): Promise<string[]> {
        this._checkDeleverageZap();
        const [_n2, _n1] = await this._deleverageRepayBands(debt, address);

        return await this.market.prices.getPrices(_n2, _n1);
    }

    public async deleverageRepayHealth(collateral: TAmount, full = true, address = ""): Promise<string> {
        this._checkDeleverageZap();
        address = _getAddress.call(this.llamalend, address);
        if (!(await this.deleverageIsAvailable(collateral, address))) return "0.0";
        const { _stablecoin, _debt } = await this.market.userPosition.userStateBigInt(address);
        const { stablecoins: deleverageStablecoins } = await this.deleverageRepayStablecoins(collateral);
        const _d_collateral = parseUnits(collateral, this.market.collateralDecimals) * BigInt(-1);
        const _d_debt = (parseUnits(deleverageStablecoins) + _stablecoin) * BigInt(-1);
        const N = await this.market.userPosition.userRange(address);

        if ((_debt + _d_debt) < 0) return "0.0";
        const contract = this.llamalend.contracts[this.market.healthCalculator ?? this.market.controller].contract;
        let _health = await contract.health_calculator(address, _d_collateral, _d_debt, full, N, this.llamalend.constantOptions) as bigint;
        _health = _health * BigInt(100);

        return formatUnits(_health);
    }

    public async deleveragePriceImpact(collateral: TAmount): Promise<string> {
        const x_BN = BN(collateral);
        const small_x_BN = BN(0.001);
        const { stablecoins, routeIdx } = await this.deleverageRepayStablecoins(collateral);
        const _y = parseUnits(stablecoins);
        const _small_y = await this.llamalend.contracts[this.market.deleverageZap].contract.get_stablecoins(fromBN(small_x_BN, this.market.collateralDecimals), routeIdx);
        const y_BN = toBN(_y);
        const small_y_BN = toBN(_small_y);
        const rateBN = y_BN.div(x_BN);
        const smallRateBN = small_y_BN.div(small_x_BN);
        if (rateBN.gt(smallRateBN)) return "0.0";

        return BN(1).minus(rateBN.div(smallRateBN)).times(100).toFixed(4);
    }

    public async _deleverageRepay(collateral: TAmount, slippage: number, estimateGas: boolean): Promise<string | TGas> {
        const { debt: currentDebt } = await this.market.userPosition.userState(this.llamalend.signerAddress);
        if (Number(currentDebt) === 0) throw Error(`Loan for ${this.llamalend.signerAddress} does not exist`);

        const { stablecoins, routeIdx } = await this.deleverageRepayStablecoins(collateral);
        const _collateral = parseUnits(collateral, this.market.collateralDecimals);
        const _debt = parseUnits(stablecoins);
        const minRecvBN = toBN(_debt).times(100 - slippage).div(100);
        const _minRecv = fromBN(minRecvBN);
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const gas = await contract.repay_extended.estimateGas(this.market.deleverageZap, [routeIdx, _collateral, _minRecv], this.llamalend.constantOptions);
        if (estimateGas) return smartNumber(gas);

        await this.llamalend.updateFeeData();
        const gasLimit = _mulBy1_3(DIGas(gas));
        return (await contract.repay_extended(this.market.deleverageZap, [routeIdx, _collateral, _minRecv], { ...this.llamalend.options, gasLimit })).hash
    }

    public async deleverageRepayEstimateGas(collateral: TAmount, slippage = 0.1): Promise<TGas> {
        this._checkDeleverageZap();
        return await this._deleverageRepay(collateral, slippage, true) as TGas;
    }

    public async deleverageRepay(collateral: TAmount, slippage = 0.1): Promise<string> {
        this._checkDeleverageZap();
        return await this._deleverageRepay(collateral, slippage, false) as string;
    }
}
