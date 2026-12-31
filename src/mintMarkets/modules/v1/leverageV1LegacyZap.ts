import type { TAmount, TGas } from "../../../interfaces.js";
import {
    buildCalldataForLeverageZapV2,
    ensureAllowance,
    ensureAllowanceEstimateGas,
    hasAllowance,
} from "../../../utils.js";
import { LeverageV1TransientZapModule } from "./leverageV1TransientZap.js";

export class LeverageV1LegacyZapModule extends LeverageV1TransientZapModule {
    public override getLeverageZapAddress(): string {
        return this.llamalend.constants.ALIASES.leverage_zap_v2_mint ?? this.llamalend.constants.ZERO_ADDRESS;
    }

    protected override _zapMaxBorrowableArgs(
        _userCollateral: bigint, _leverageCollateral: bigint, N: number | bigint, _pAvg: bigint
    ): unknown[] {
        return [this.market.controller, _userCollateral, _leverageCollateral, N, _pAvg];
    }

    private async _callbackArgs(_minRecv: bigint, router: string, exchangeCalldata: string): Promise<unknown[]> {
        const controllerId = await this._getControllerId();
        return [this.getLeverageZapAddress(), [], buildCalldataForLeverageZapV2({ controllerId, _minRecv, router, exchangeCalldata })];
    }

    protected override async _createLoanContractCall(
        _userCollateral: bigint, _debt: bigint, _minRecv: bigint, range: number, router: string, exchangeCalldata: string, estimateGas: boolean
    ): Promise<string | TGas> {
        const args = [_userCollateral, _debt, range, ...await this._callbackArgs(_minRecv, router, exchangeCalldata)];
        return await this._sendTx(this.market.controller, "create_loan_extended", args, estimateGas);
    }

    protected override async _borrowMoreContractCall(
        _userCollateral: bigint, _debt: bigint, _minRecv: bigint, router: string, exchangeCalldata: string, estimateGas: boolean
    ): Promise<string | TGas> {
        const args = [_userCollateral, _debt, ...await this._callbackArgs(_minRecv, router, exchangeCalldata)];
        return await this._sendTx(this.market.controller, "borrow_more_extended", args, estimateGas);
    }

    protected override async _repayContractCall(
        _collateralToSpend: bigint, _minRecv: bigint, router: string, exchangeCalldata: string, estimateGas: boolean
    ): Promise<string | TGas> {
        return await this._sendTx(this.market.controller, "repay_extended", await this._callbackArgs(_minRecv, router, exchangeCalldata), estimateGas);
    }

    protected override _collateralSpender(): string {
        return this.market.controller;
    }

    public override async leverageIsControllerApproved(): Promise<boolean> {
        return true;
    }

    public override async leverageRepayIsApproved({ userCollateral }: {
        userCollateral: TAmount
    }): Promise<boolean> {
        this._checkLeverageZap();
        return await hasAllowance.call(this.llamalend,
            [this.market.coinAddresses[1]],
            [userCollateral],
            this.llamalend.signerAddress,
            this.getLeverageZapAddress()
        );
    }

    public override async leverageRepayApproveEstimateGas ({ userCollateral, isMax = false }: {
        userCollateral: TAmount,
        isMax?: boolean,
    }): Promise<TGas> {
        this._checkLeverageZap();
        return await ensureAllowanceEstimateGas.call(this.llamalend,
            [this.market.coinAddresses[1]],
            [userCollateral],
            this.getLeverageZapAddress(),
            isMax
        );
    }

    public override async leverageRepayApprove({ userCollateral, isMax = false }: {
        userCollateral: TAmount,
        isMax?: boolean,
    }): Promise<string[]> {
        this._checkLeverageZap();
        return await ensureAllowance.call(this.llamalend,
            [this.market.coinAddresses[1]],
            [userCollateral],
            this.getLeverageZapAddress(),
            isMax
        );
    }
}
