import memoize from "memoizee";
import { StatsBaseModule } from "../common/statsBase.js";
import {cacheKey, cacheStats} from "../../../cache";
import BigNumber from "bignumber.js";
import {BN} from "../../../utils";

export class StatsV2Module extends StatsBaseModule {
    protected _fetchAdminPercentage = memoize(async (): Promise<bigint> => {
        return await this.llamalend.contracts[this.market.addresses.controller].contract.admin_percentage(this.llamalend.constantOptions);
    }, {
        promise: true,
        maxAge: 30 * 60 * 1000, // 30m
    });

    protected _fetchAdminFee = async (): Promise<bigint> => BigInt(0);

    protected _getAdminFeesXY = async (): Promise<[bigint, bigint]> => [BigInt(0), BigInt(0)];

    protected async _statsCapAndAvailableFromAPI() {
        const market = await this._fetchMarketDataFromAPI();
        return {
            totalAssets: market.totalSupplied.total.toString(),
            borrowCap: market.borrowCap.total.toString(),
            available: market.availableToBorrow.total.toString(),
            availableForBorrow: market.availableToBorrow.total.toString(),
        };
    }

    protected async _statsCapAndAvailableOnChain(isGetter: boolean): Promise<{ borrowCap: string, available: string, totalAssets: string, availableForBorrow: string }> {
        const vaultContract = this.llamalend.contracts[this.market.addresses.vault].multicallContract;
        const controllerContract = this.llamalend.contracts[this.market.addresses.controller].multicallContract;

        const totalAssetsKey = cacheKey(this.market.addresses.vault, 'totalAssets', this.market.addresses.controller);
        const capKey = cacheKey(this.market.addresses.controller, 'borrow_cap');
        const availableKey = cacheKey(this.market.addresses.controller, 'available_balance');
        const totalDebtKey = cacheKey(this.market.addresses.controller, 'total_debt');
        const adminFeesKey = cacheKey(this.market.addresses.controller, 'admin_fees');
        let _cap: bigint, _available: bigint, _totalAssets: bigint, _totalDebt: bigint, _adminFees: bigint;
        if(isGetter && cacheStats.hasAll([totalAssetsKey, capKey, availableKey, totalDebtKey, adminFeesKey])) {
            _totalAssets = cacheStats.get(totalAssetsKey);
            _cap = cacheStats.get(capKey);
            _available = cacheStats.get(availableKey);
            _totalDebt = cacheStats.get(totalDebtKey);
            _adminFees = cacheStats.get(adminFeesKey);
        } else {
            [_totalAssets, _available, _cap, _totalDebt, _adminFees] = await this.llamalend.multicallProvider.all([
                vaultContract.totalAssets(this.market.addresses.controller),
                controllerContract.available_balance(),
                controllerContract.borrow_cap(),
                controllerContract.total_debt(),
                controllerContract.admin_fees(),
            ]);

            if(!isGetter) {
                cacheStats.set(totalAssetsKey, _totalAssets);
                cacheStats.set(capKey, _cap);
                cacheStats.set(availableKey, _available);
                cacheStats.set(totalDebtKey, _totalDebt);
                cacheStats.set(adminFeesKey, _adminFees);
            }
        }

        const totalAssets = this.llamalend.formatUnits(_totalAssets, this.market.borrowed_token.decimals);
        const borrowCap = this.llamalend.formatUnits(_cap, this.market.borrowed_token.decimals);
        const availableBalance = this.llamalend.formatUnits(_available, this.market.borrowed_token.decimals);
        const adminFees = this.llamalend.formatUnits(_adminFees, this.market.borrowed_token.decimals);
        // available_balance() includes accrued admin fees, which are reserved and can be neither borrowed nor withdrawn
        const available = BigNumber.max(BN(availableBalance).minus(BN(adminFees)), 0).toFixed();
        const totalDebt = this.llamalend.formatUnits(_totalDebt, this.market.borrowed_token.decimals);
        const availableForBorrow = BigNumber.min(BN(available), BN(borrowCap).minus(BN(totalDebt))).toFixed();

        return { totalAssets, borrowCap, available, availableForBorrow }
    }
}
