import { lowerCaseValues } from "./utils.js";


export const ALIASES_ETHEREUM = lowerCaseValues({
    "crv": "0xD533a949740bb3306d119CC777fa900bA034cd52",
    "one_way_factory": "0xeA6876DDE9e3467564acBeE1Ed5bac88783205E0",
    "one_way_factory_v2": "0x8f6B56EC5ddF1F2691a1059f1D3cd97Ac9EaB0bd",
    "gauge_controller": "0x2F50D538606Fa9EDD2B11E2446BEb18C9D5846bB",
    "minter": '0xd061D61a4d941c39E5453435B6345Dc261C2fcE0',
    "gauge_factory": "0xabC000d88f23Bb45525E447528DBF656A9D55bf5",
    "gauge_factory_v2": "0x64e1a69732fAC63F6790b3d8a34C5D713cC623E6",
    "leverage_zap_deprecated": "0xC8E8430dc7Cb23C32543329acCC68c9055C23e18", // odos v3
    "leverage_zap_v2": "0x19010d0f5D5a88aC609B568c91057679eed643d3",
    "leverage_zap_v2_transient": "0x9577086c6E38d38359872F903Da201f1bdCc0323",
    "leverage_zap_v2_llv2": "0xFE02553d3Ba4c3f39F36a4632F91404DF94b9AE2",
    "leverage_zap_v2_mint": "0xe1834af57923059b4306b468013262d73f344d4e",
    "leverage_zap_v2_mint_transient": "0x227d2f40E3a66C0344D8Af373b4d48A8744d6560",
    "leverage_zap_v2_mint_v2": "0x0000000000000000000000000000000000000000",
    "leverage_markets_start_id": "9",
    "leverage_markets_transient_start_id": "28",
    "leverage_mint_markets_transient_start_id": "6",
    "crvUSD": "0xf939E0A03FB07F59A73314E73794Be0E57ac1b4E",
    "st_crvUSD": "0x0655977FEb2f289A4aB78af67BAB0d17aAb84367",
});

export const ALIASES_ARBITRUM = lowerCaseValues({
    "crv": "0x11cDb42B0EB46D95f990BeDD4695A6e3fA034978",
    "one_way_factory": "0xcaEC110C784c9DF37240a8Ce096D352A75922DeA",
    "gauge_controller": "0x2F50D538606Fa9EDD2B11E2446BEb18C9D5846bB",
    "gauge_factory": "0xabC000d88f23Bb45525E447528DBF656A9D55bf5",
    "leverage_zap_deprecated": "0xFE02553d3Ba4c3f39F36a4632F91404DF94b9AE2", // odos v3
    "leverage_zap_v2": "0x227d2f40E3a66C0344D8Af373b4d48A8744d6560",
    "leverage_zap_v2_transient": "0x92ACc17211ed8C38B2Bbe3b98388d29630a9A8F9",
    "leverage_zap_v2_llv2": "0x0000000000000000000000000000000000000000",
    "leverage_markets_start_id": "9",
});

export const ALIASES_OPTIMISM = lowerCaseValues({
    "crv": "0x0994206dfE8De6Ec6920FF4D779B0d950605Fb53",
    "one_way_factory": "0x5EA8f3D674C70b020586933A0a5b250734798BeF",
    "one_way_factory_v2": "0x5F94073E3f51c1FFf92ffc6b4B06b7Af193B3640",
    "gauge_controller": "0x2F50D538606Fa9EDD2B11E2446BEb18C9D5846bB",
    "gauge_factory_old": "0xabC000d88f23Bb45525E447528DBF656A9D55bf5",
    "gauge_factory": "0x871fBD4E01012e2E8457346059e8C189d664DbA4",
    "old_gauge_end_index": "4",
    "leverage_zap_deprecated": "0xBFab8ebc836E1c4D81837798FC076D219C9a1855", // odos v3
    "leverage_zap_v2": "0x56C526b0159a258887e0d79ec3a80dfb940d0cD7",
    "leverage_zap_v2_transient": "0x14269e613dEc3E204441a8c414db5562A9955971",
    "leverage_zap_v2_llv2": "0xA7a4bb50AF91f90b6fEb3388E7f8286aF45b299B",
    "leverage_markets_start_id": "0",
    "leverage_markets_transient_start_id": "0",
    "gas_oracle": '0xc0d3C0d3C0d3c0D3C0D3C0d3C0d3C0D3C0D3000f',
    "gas_oracle_blob": '0x420000000000000000000000000000000000000f',
});

export const ALIASES_FRAXTAL = lowerCaseValues({
    "crv": "0x331B9182088e2A7d6D3Fe4742AbA1fB231aEcc56",
    "one_way_factory": "0xf3c9bdAB17B7016fBE3B77D17b1602A7db93ac66",
    "gauge_controller": "0x0000000000000000000000000000000000000000", // <--- TODO CHANGE
    "gauge_factory_old": "0xeF672bD94913CB6f1d2812a6e18c1fFdEd8eFf5c",
    "gauge_factory": "0x0b8d6b6cefc7aa1c2852442e518443b1b22e1c52",
    "old_gauge_end_index": "3",
    "leverage_zap_deprecated": "0x3294514B78Df4Bb90132567fcf8E5e99f390B687", // odos v3
    "leverage_zap_v2": "0xA7a4bb50AF91f90b6fEb3388E7f8286aF45b299B",
    "leverage_zap_v2_transient": "0xD958ECB9df78D85058d46782E0010fdA8Ba0bCAb",
    "leverage_zap_v2_llv2": "0x0000000000000000000000000000000000000000",
    "leverage_markets_start_id": "0",
    "leverage_markets_transient_start_id": "0",
});

export const ALIASES_SONIC = lowerCaseValues({
    "crv": "0x5Af79133999f7908953E94b7A5CF367740Ebee35",
    "one_way_factory": "0x30d1859dad5a52ae03b6e259d1b48c4b12933993",
    "gauge_controller": "0x2F50D538606Fa9EDD2B11E2446BEb18C9D5846bB",
    "gauge_factory": "0xf3A431008396df8A8b2DF492C913706BDB0874ef",
    "leverage_zap_deprecated": "0x0fE38dCC905eC14F6099a83Ac5C93BF2601300CF", // odos v3
    "leverage_zap_v2": "0xEfadDdE5B43917CcC738AdE6962295A0B343f7CE",
    "leverage_zap_v2_transient": "0x69522fb5337663d3B4dFB0030b881c1A750Adb4f",
    "leverage_zap_v2_llv2": "0x0000000000000000000000000000000000000000",
    "leverage_markets_start_id": "0",
    "leverage_markets_transient_start_id": "0",
});
