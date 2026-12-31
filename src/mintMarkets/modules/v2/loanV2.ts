import type { TAmount } from "../../../interfaces.js";
import type { ILoanV2 } from "../../interfaces/v2/index.js";
import { _getAddress, formatUnits, parseUnits } from "../../../utils.js";
import { LoanBaseModule, type IPosition } from "../common/loanBase.js";

const WAD = parseUnits("1");
const NO_CALLDATA = "0x";

export class LoanV2Module extends LoanBaseModule implements ILoanV2 {
    private _signerOrZero(): string {
        return this.llamalend.signerAddress || this.llamalend.constants.ZERO_ADDRESS;
    }

    protected _maxBorrowableArgs(_collateral: bigint, N: number): unknown[] {
        return [_collateral, N, this._signerOrZero()];
    }

    protected _calcN1Args(_collateral: bigint, _debt: bigint, N: number, address: string): unknown[] {
        return [_collateral, _debt, N, address || this.llamalend.constants.ZERO_ADDRESS];
    }

    protected _minCollateralArgs(_debt: bigint, _N: bigint, address: string): unknown[] {
        return [_debt, _N, address];
    }

    protected _tokensToLiquidateArgs(address: string): unknown[] {
        return [address, WAD];
    }

    protected _createLoanArgs(_collateral: bigint, _debt: bigint, range: number): unknown[] {
        return [_collateral, _debt, range, this.llamalend.signerAddress, this.llamalend.constants.ZERO_ADDRESS, NO_CALLDATA];
    }

    protected _borrowMoreArgs(_collateral: bigint, _debt: bigint): unknown[] {
        return [_collateral, _debt, this.llamalend.signerAddress, this.llamalend.constants.ZERO_ADDRESS, NO_CALLDATA];
    }

    protected _removeCollateralArgs(_collateral: bigint): unknown[] {
        return [_collateral, this.llamalend.signerAddress];
    }

    protected _repayArgs(_debt: bigint, address: string, n: number | bigint, shrink: boolean): unknown[] {
        return [_debt, address, n, this.llamalend.constants.ZERO_ADDRESS, NO_CALLDATA, shrink];
    }

    protected _liquidateArgs(address: string, _minAmount: bigint): unknown[] {
        return [address, _minAmount, WAD, this.llamalend.constants.ZERO_ADDRESS, NO_CALLDATA];
    }

    protected _partialLiquidateCall(address: string, _minAmount: bigint, frac: string): { method: string, args: unknown[] } {
        return { method: "liquidate", args: [address, _minAmount, frac, this.llamalend.constants.ZERO_ADDRESS, NO_CALLDATA] };
    }

    protected async _maxAdditionalBorrowable(address: string, _dCollateral: bigint, { _N }: IPosition): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;

        return await contract.max_borrowable(_dCollateral, _N, address, this.llamalend.constantOptions);
    }

    protected async _createLoanHealth(_collateral: bigint, _debt: bigint, range: number, full: boolean, address: string): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        return await contract.create_loan_health_preview(_collateral, _debt, range, address, full, this.llamalend.constantOptions);
    }

    protected async _borrowMoreHealth(_collateral: bigint, _debt: bigint, full: boolean, address: string): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        return await contract.borrow_more_health_preview(_collateral, _debt, address, full, this.llamalend.constantOptions);
    }

    protected async _addCollateralHealth(_collateral: bigint, full: boolean, address: string): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        return await contract.add_collateral_health_preview(_collateral, address, full, this.llamalend.constantOptions);
    }

    protected async _removeCollateralHealth(_collateral: bigint, full: boolean, address: string): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        return await contract.remove_collateral_health_preview(_collateral, address, full, this.llamalend.constantOptions);
    }

    protected async _repayHealth(_debt: bigint, shrink: boolean, full: boolean, address: string): Promise<bigint> {
        const contract = this.llamalend.contracts[this.market.controller].contract;
        return await contract.repay_health_preview(0, _debt, address, shrink, full, this.llamalend.constantOptions);
    }

    private async _activeBand(): Promise<bigint> {
        return await this.llamalend.contracts[this.market.address].contract.active_band_with_skip(this.llamalend.constantOptions);
    }

    protected async _repayBands(_debt: bigint, address: string, shrink: boolean): Promise<[bigint, bigint]> {
        const { _collateral, _stablecoin, _debt: _currentDebt, _N } = await this._getPosition(address);

        let _newDebt = _currentDebt - _debt;
        let _newN = _N;
        if (_stablecoin > BigInt(0)) {
            const _bands = await this.market.userPosition.userBandsBigInt(address);
            if (!shrink) return _bands;

            const [_n2, _n1] = _bands;
            const _activeBand = await this._activeBand();
            if (_n1 <= _activeBand) _newN = _n2 - _activeBand;
            _newDebt -= _stablecoin;
        }
        const _n1 = await this._calcN1(_collateral, _newDebt, Number(_newN), address);

        return [_n1 + _newN - BigInt(1), _n1];
    }

    public async tokensToShrink(dCollateral: TAmount = 0, address = ""): Promise<string> {
        address = _getAddress.call(this.llamalend, address);
        const contract = this.llamalend.contracts[this.market.controller].contract;
        const _tokens = await contract.tokens_to_shrink(address, parseUnits(dCollateral, this.market.collateralDecimals), this.llamalend.constantOptions) as bigint;

        return formatUnits(_tokens);
    }

    public async isRepayWithShrinkAvailable(address = ""): Promise<boolean> {
        address = _getAddress.call(this.llamalend, address);
        const { _stablecoin } = await this.market.userPosition.userStateBigInt(address);
        if (_stablecoin === BigInt(0)) return false;

        const [[_n2], _activeBand] = await Promise.all([this.market.userPosition.userBandsBigInt(address), this._activeBand()]);

        return _n2 >= _activeBand + BigInt(this.market.minBands);
    }
}
