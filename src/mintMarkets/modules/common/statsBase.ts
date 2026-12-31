import memoize from "memoizee";
import type { Call } from "@curvefi/ethcall";
import type { IRates } from "../../../interfaces.js";
import type { Llamalend } from "../../../llamalend.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {
    toBN,
    isEth,
    formatUnits,
} from "../../../utils.js";

export abstract class StatsBaseModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    protected abstract _adminFeeCalls(): Call[];

    protected abstract _adminFeesXYCalls(): Call[];

    private _buildRatesObject(rate: bigint): IRates {
        const borrowApr = toBN(rate).times(365).times(86400).times(100).toString();
        const borrowApy = String(((2.718281828459 ** (toBN(rate).times(365).times(86400)).toNumber()) - 1) * 100);
        return {
            borrowApr,
            borrowApy,
            lendApr: "0",
            lendApy: "0",
        };
    }

    public statsParameters = memoize(async (): Promise<{
        fee: string,
        admin_fee: string,
        rates: IRates,
        future_rates: IRates,
        liquidation_discount: string,
        loan_discount: string,
    }> => {
        const llammaContract = this.llamalend.contracts[this.market.address].multicallContract;
        const controllerContract = this.llamalend.contracts[this.market.controller].multicallContract;
        const monetaryPolicyContract = this.llamalend.contracts[this.market.monetaryPolicy].multicallContract;

        const calls = [
            llammaContract.fee(),
            llammaContract.rate(),
            "rate(address)" in this.llamalend.contracts[this.market.monetaryPolicy].contract ? monetaryPolicyContract.rate(this.market.controller) : monetaryPolicyContract.rate(),
            controllerContract.liquidation_discount(),
            controllerContract.loan_discount(),
            ...this._adminFeeCalls(),
        ]

        const [_fee, _rate, _mp_rate, _liquidation_discount, _loan_discount, _admin_fee = BigInt(0)] =
            await this.llamalend.multicallProvider.all(calls) as bigint[];
        const [fee, admin_fee, liquidation_discount, loan_discount] = [_fee, _admin_fee, _liquidation_discount, _loan_discount]
            .map((x) => formatUnits(x * BigInt(100)));

        const rates = this._buildRatesObject(_rate);
        const future_rates = this._buildRatesObject(_mp_rate);

        return { fee, admin_fee, rates, future_rates, liquidation_discount, loan_discount }
    },
    {
        promise: true,
        maxAge: 5 * 60 * 1000,
    });

    private async _fetchAmmBalances(): Promise<[bigint, bigint]> {
        const crvusdContract = this.llamalend.contracts[this.llamalend.crvUsdAddress].multicallContract;
        const collateralContract = this.llamalend.contracts[isEth(this.market.collateral) ? this.llamalend.constants.WETH : this.market.collateral].multicallContract;
        const [_crvusdBalance, _collateralBalance, _crvusdAdminFees = BigInt(0), _collateralAdminFees = BigInt(0)] =
            await this.llamalend.multicallProvider.all([
                crvusdContract.balanceOf(this.market.address),
                collateralContract.balanceOf(this.market.address),
                ...this._adminFeesXYCalls(),
            ]) as bigint[];

        return [_crvusdBalance - _crvusdAdminFees, _collateralBalance - _collateralAdminFees];
    }

    public async statsBalances(): Promise<[string, string]> {
        const [_stablecoin, _collateral] = await this._fetchAmmBalances();

        return [formatUnits(_stablecoin), formatUnits(_collateral, this.market.collateralDecimals)];
    }

    public statsMaxMinBands = memoize(async (): Promise<[number, number]> => {
        const llammaContract = this.llamalend.contracts[this.market.address].multicallContract;

        const calls1 = [
            llammaContract.max_band(),
            llammaContract.min_band(),
        ]

        return (await this.llamalend.multicallProvider.all(calls1) as bigint[]).map((_b) => Number(_b)) as [number, number];
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public statsActiveBand = memoize(async (): Promise<number> => {
        return Number((await this.llamalend.contracts[this.market.address].contract.active_band_with_skip()))
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public async statsLiquidatingBand(): Promise<number | null> {
        const activeBand = await this.statsActiveBand();
        const { stablecoin, collateral } = await this.statsBandBalances(activeBand);
        if (Number(stablecoin) > 0 && Number(collateral) > 0) return activeBand;
        return null
    }

    private _formatBand(_stablecoin: bigint, _collateral: bigint): { stablecoin: string, collateral: string } {
        const [integer, fraction = "0"] = formatUnits(_collateral).split(".");

        return {
            stablecoin: formatUnits(_stablecoin),
            collateral: integer + "." + fraction.slice(0, this.market.collateralDecimals),
        }
    }

    public async statsBandBalances(n: number): Promise<{ stablecoin: string, collateral: string }> {
        const llammaContract = this.llamalend.contracts[this.market.address].multicallContract;
        const calls = [];
        calls.push(llammaContract.bands_x(n), llammaContract.bands_y(n));

        const _balances: bigint[] = await this.llamalend.multicallProvider.all(calls);

        return this._formatBand(_balances[0], _balances[1]);
    }

    public async statsBandsBalances(): Promise<{ [index: number]: { stablecoin: string, collateral: string } }> {
        const [max_band, min_band]: number[] = await this.statsMaxMinBands();

        const llammaContract = this.llamalend.contracts[this.market.address].multicallContract;
        const calls = [];
        for (let i = min_band; i <= max_band; i++) {
            calls.push(llammaContract.bands_x(i), llammaContract.bands_y(i));
        }

        const _bands: bigint[] = await this.llamalend.multicallProvider.all(calls);

        const bands: { [index: number]: { stablecoin: string, collateral: string } } = {};
        for (let i = min_band; i <= max_band; i++) {
            const _i = i - min_band
            bands[i] = this._formatBand(_bands[2 * _i], _bands[(2 * _i) + 1]);
        }

        return bands
    }

    public statsTotalSupply = memoize(async (): Promise<string> => {
        const controllerContract = this.llamalend.contracts[this.market.controller].multicallContract;
        const calls = [controllerContract.minted(), controllerContract.redeemed()]
        const [_minted, _redeemed]: bigint[] = await this.llamalend.multicallProvider.all(calls);

        return toBN(_minted).minus(toBN(_redeemed)).toString();
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public statsTotalDebt = memoize(async (): Promise<string> => {
        const debt = await this.llamalend.contracts[this.market.controller].contract.total_debt(this.llamalend.constantOptions);

        return formatUnits(debt);
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public statsTotalStablecoin = memoize(async (): Promise<string> => {
        const [_stablecoin] = await this._fetchAmmBalances();

        return toBN(_stablecoin).toString()
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public statsTotalCollateral = memoize(async (): Promise<string> => {
        const [, _collateral] = await this._fetchAmmBalances();

        return toBN(_collateral, this.market.collateralDecimals).toString()
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public statsCapAndAvailable = memoize(async (): Promise<{ "cap": string, "available": string }> => {
        const factoryContract = this.llamalend.contracts[this.llamalend.constants.FACTORY].multicallContract;
        const crvusdContract = this.llamalend.contracts[this.llamalend.crvUsdAddress].multicallContract;

        const [_cap, _available]: bigint[] = await this.llamalend.multicallProvider.all([
            factoryContract.debt_ceiling(this.market.controller),
            crvusdContract.balanceOf(this.market.controller),
        ]);

        return { "cap": formatUnits(_cap), "available": formatUnits(_available) }
    },
    {
        promise: true,
        maxAge: 60 * 1000,
    });

    public oracleAddress = memoize(async (): Promise<string> => {
        const _address = await this.llamalend.contracts[this.market.address].contract.price_oracle_contract(this.llamalend.constantOptions) as string;
        return _address;
    },
    {
        promise: true,
    });
}
