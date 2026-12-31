import { isEth } from "../../../utils.js";
import { LoanV1Module } from "./loanV1.js";

export class LoanV1LegacyModule extends LoanV1Module {
    protected override _maxBorrowableArgs(_collateral: bigint, N: number): unknown[] {
        return [_collateral, N];
    }

    protected override _maxPositionDebtArgs(_collateral: bigint, _N: bigint): unknown[] {
        return [_collateral, _N];
    }

    protected override _removeCollateralArgs(_collateral: bigint): unknown[] {
        return [_collateral, isEth(this.market.collateral)];
    }

    protected override _repayArgs(_debt: bigint, address: string, n: number | bigint, shrink: boolean): unknown[] {
        return [...super._repayArgs(_debt, address, n, shrink), isEth(this.market.collateral)];
    }

    protected override _liquidateArgs(address: string, _minAmount: bigint): unknown[] {
        return [address, _minAmount, isEth(this.market.collateral)];
    }

    protected override _partialLiquidateCall(address: string, _minAmount: bigint, frac: string): { method: string, args: unknown[] } {
        return {
            method: "liquidate_extended",
            args: [address, _minAmount, frac, isEth(this.market.collateral), this.llamalend.constants.ZERO_ADDRESS, []],
        };
    }
}
