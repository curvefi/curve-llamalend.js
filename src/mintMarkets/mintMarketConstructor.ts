import { MintMarketTemplate } from "./MintMarketTemplate.js";
import type { ILlamma } from "../interfaces.js";
import type { Llamalend } from "../llamalend.js";
import { findMarketEntry } from "../utils.js";
import { setupMintMarketContracts } from "./setupContracts.js";

export const getMintMarket = function (this: Llamalend, idOrController: string): MintMarketTemplate {
    const cached = findMarketEntry(this.mintMarkets, idOrController, (market) => market.controller);
    if (cached) return cached[1];

    const entry = findMarketEntry(this.constants.LLAMMAS, idOrController, (data) => data.controller_address);
    if (!entry) throw new Error(`No market with id or controller ${idOrController} found`);
    const [id, data] = entry;
    this.mintMarkets[id] = new MintMarketTemplate(id, data, this);
    return this.mintMarkets[id];
}

export const getMintMarketByData = function (this: Llamalend, id: string, llammaData: ILlamma): MintMarketTemplate {
    setupMintMarketContracts(this, llammaData);
    this.mintMarkets[id] = new MintMarketTemplate(id, llammaData, this);

    return this.mintMarkets[id];
}
