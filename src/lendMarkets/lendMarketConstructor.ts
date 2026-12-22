import { LendMarketTemplate } from "./LendMarketTemplate.js";
import type { IOneWayMarket } from "../interfaces.js";
import type { Llamalend } from "../llamalend.js";
import { setupLendMarketContracts } from "./setupContracts.js";

export const getLendMarket = function (this: Llamalend, idOrController: string): LendMarketTemplate<'v1'> | LendMarketTemplate<'v2'> {
    const lendMarketId = this.constants.LEND_MARKET_IDS[idOrController.toLowerCase()] ?? idOrController;
    if (typeof lendMarketId !== "string" || lendMarketId in Object.prototype) throw new Error(`Lend market with id or controller ${idOrController} not found`);
    if (!(lendMarketId in this.lendMarkets)) {
        const marketData = this.constants.ONE_WAY_MARKETS[lendMarketId] || this.constants.ONE_WAY_MARKETS_V2[lendMarketId];
        if (!marketData) throw new Error(`Lend market with id or controller ${idOrController} not found`);
        if (marketData.version === 'v2') {
            this.lendMarkets[lendMarketId] = new LendMarketTemplate<'v2'>(lendMarketId, marketData, this);
        } else {
            this.lendMarkets[lendMarketId] = new LendMarketTemplate<'v1'>(lendMarketId, marketData, this);
        }
    }
    return this.lendMarkets[lendMarketId];
}

export const getLendMarketByData = function (this: Llamalend, id: string, marketData: IOneWayMarket): LendMarketTemplate<'v1'> | LendMarketTemplate<'v2'> {
    setupLendMarketContracts(this, marketData);
    const ids = this.constants.LEND_MARKET_IDS;
    const previous = this.lendMarkets[id]?.addresses.controller.toLowerCase();

    if (marketData.version === 'v2') {
        this.lendMarkets[id] = new LendMarketTemplate<'v2'>(id, marketData, this);
    } else {
        this.lendMarkets[id] = new LendMarketTemplate<'v1'>(id, marketData, this);
    }

    if (previous && ids[previous] === id) delete ids[previous];
    ids[marketData.addresses.controller.toLowerCase()] = id;
    return this.lendMarkets[id];
}
