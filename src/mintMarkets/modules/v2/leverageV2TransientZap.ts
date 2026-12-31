import { LeverageZapV2BaseModule } from "../common/leverageZapV2Base.js";

export class LeverageV2TransientZapModule extends LeverageZapV2BaseModule {
    public getLeverageZapAddress(): string {
        return this.llamalend.constants.ALIASES.leverage_zap_v2_mint_v2 ?? this.llamalend.constants.ZERO_ADDRESS;
    }

    public hasLeverage(): boolean {
        return this.getLeverageZapAddress() !== this.llamalend.constants.ZERO_ADDRESS;
    }

    private _signerOrZero(): string {
        return this.llamalend.signerAddress || this.llamalend.constants.ZERO_ADDRESS;
    }

    protected _zapMaxBorrowableArgs(
        _userCollateral: bigint, _leverageCollateral: bigint, N: number | bigint, _pAvg: bigint
    ): unknown[] {
        return [this.market.controller, _userCollateral, _leverageCollateral, N, _pAvg, this._signerOrZero()];
    }

    protected _calcN1Args(_collateral: bigint, _debt: bigint, N: number, user = this._signerOrZero()): unknown[] {
        return [_collateral, _debt, N, user];
    }

    protected async _maxAdditionalBorrowable(
        _stateCollateral: bigint, _dCollateral: bigint, _N: bigint, _stateDebt: bigint, user: string
    ): Promise<bigint> {
        return await this.llamalend.contracts[this.market.controller].contract.max_borrowable(
            _dCollateral, _N, user, this.llamalend.constantOptions
        );
    }

    protected async _calcBorrowHealth(
        _dCollateral: bigint, _dDebt: bigint, N: number, full: boolean, user?: string
    ): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        if (user === undefined) {
            return await contract.create_loan_health_preview(_dCollateral, _dDebt, N, this._signerOrZero(), full, this.llamalend.constantOptions);
        }
        return await contract.borrow_more_health_preview(_dCollateral, _dDebt, user, full, this.llamalend.constantOptions);
    }

    protected async _calcRepayHealth(
        _collateralToSpend: bigint, _repaidDebt: bigint, N: number, full: boolean, user: string
    ): Promise<bigint> {
        const shrink = false;
        return await this.llamalend.contracts[this.market.controller].contract.repay_health_preview(
            _collateralToSpend, _repaidDebt, user, shrink, full, this.llamalend.constantOptions
        );
    }

    protected override _repayExtraArgs(): unknown[] {
        const shrink = false;
        return [shrink];
    }
}
