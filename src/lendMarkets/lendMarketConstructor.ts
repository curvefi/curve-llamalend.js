import { LendMarketTemplate } from "./LendMarketTemplate.js";
import type { IOneWayMarket } from "../interfaces.js";
import type { Llamalend } from "../llamalend.js";
import { findMarketEntry } from "../utils.js";
import { setupLendMarketContracts } from "./setupContracts.js";

export const getLendMarket = function (this: Llamalend, idOrController: string): LendMarketTemplate<'v1'> | LendMarketTemplate<'v2'> {
    const cached = findMarketEntry(this.lendMarkets, idOrController, (market) => market.addresses.controller);
    if (cached) return cached[1];

    const controllerOf = (data: IOneWayMarket) => data.addresses.controller;
    const entry = findMarketEntry(this.constants.ONE_WAY_MARKETS, idOrController, controllerOf)
        ?? findMarketEntry(this.constants.ONE_WAY_MARKETS_V2, idOrController, controllerOf);
    if (!entry) throw new Error(`Lend market with id or controller ${idOrController} not found`);
    const [id, data] = entry;
    this.lendMarkets[id] = data.version === 'v2'
        ? new LendMarketTemplate<'v2'>(id, data, this)
        : new LendMarketTemplate<'v1'>(id, data, this);
    return this.lendMarkets[id];
}

export const getLendMarketByData = function (this: Llamalend, id: string, marketData: IOneWayMarket): LendMarketTemplate<'v1'> | LendMarketTemplate<'v2'> {
    setupLendMarketContracts(this, marketData);

    if (marketData.version === 'v2') {
        this.lendMarkets[id] = new LendMarketTemplate<'v2'>(id, marketData, this);
    } else {
        this.lendMarkets[id] = new LendMarketTemplate<'v1'>(id, marketData, this);
    }

    return this.lendMarkets[id];
}
