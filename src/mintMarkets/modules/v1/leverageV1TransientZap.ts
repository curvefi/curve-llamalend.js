import { LeverageZapV2BaseModule } from "../common/leverageZapV2Base.js";

export class LeverageV1TransientZapModule extends LeverageZapV2BaseModule {
    public getLeverageZapAddress(): string {
        return this.llamalend.constants.ALIASES.leverage_zap_v2_mint_transient ?? this.llamalend.constants.ZERO_ADDRESS;
    }

    public hasLeverage(): boolean {
        return this.market.isDeleverageSupported && this.getLeverageZapAddress() !== this.llamalend.constants.ZERO_ADDRESS;
    }

    protected _zapMaxBorrowableArgs(
        _userCollateral: bigint, _leverageCollateral: bigint, N: number | bigint, _pAvg: bigint
    ): unknown[] {
        const user = this.llamalend.signerAddress || this.llamalend.constants.ZERO_ADDRESS;
        return [this.market.controller, _userCollateral, _leverageCollateral, N, _pAvg, user];
    }

    protected _calcN1Args(_collateral: bigint, _debt: bigint, N: number): unknown[] {
        return [_collateral, _debt, N];
    }

    protected async _maxAdditionalBorrowable(
        _stateCollateral: bigint, _dCollateral: bigint, _N: bigint, _stateDebt: bigint
    ): Promise<bigint> {
        const _maxDebt = await this.llamalend.contracts[this.market.controller].contract.max_borrowable(
            _stateCollateral + _dCollateral, _N, _stateDebt, this.llamalend.constantOptions
        ) as bigint;
        return _maxDebt - _stateDebt;
    }

    private async _calcHealth(_dCollateral: bigint, _dDebt: bigint, N: number, full: boolean, user: string): Promise<bigint> {
        return await this.llamalend.contracts[this.market.controller].contract.health_calculator(
            user, _dCollateral, _dDebt, full, N, this.llamalend.constantOptions
        );
    }

    protected async _calcBorrowHealth(
        _dCollateral: bigint, _dDebt: bigint, N: number, full: boolean, user = this.llamalend.constants.ZERO_ADDRESS
    ): Promise<bigint> {
        return await this._calcHealth(_dCollateral, _dDebt, N, full, user);
    }

    protected async _calcRepayHealth(
        _collateralToSpend: bigint, _repaidDebt: bigint, N: number, full: boolean, user: string
    ): Promise<bigint> {
        return await this._calcHealth(-_collateralToSpend, -_repaidDebt, N, full, user);
    }
}
