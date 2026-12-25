import { describe, expect, it } from "vitest";
import type { APGamesInformation } from "@abstractplay/gameslib";
import { isProductionThumbnailGame } from "./thumbnailConfig.js";

function stubInfo(overrides: Partial<APGamesInformation> & Pick<APGamesInformation, "uid">): APGamesInformation {
    return {
        name: overrides.uid,
        playercounts: [2],
        version: "0",
        categories: [],
        ...overrides,
    } as APGamesInformation;
}

describe("isProductionThumbnailGame", () => {
    it("treats missing flags as production", () => {
        expect(isProductionThumbnailGame(stubInfo({ uid: "hinge" }))).toBe(true);
    });

    it("excludes experimental", () => {
        expect(
            isProductionThumbnailGame(stubInfo({ uid: "gipf", flags: ["automove", "experimental"] })),
        ).toBe(false);
    });

    it("includes empty flags", () => {
        expect(isProductionThumbnailGame(stubInfo({ uid: "trax", flags: [] }))).toBe(true);
    });
});