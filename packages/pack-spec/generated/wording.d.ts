/* Generated from schema/wording.schema.json by scripts/types.mjs; do not edit. */

export interface APackSWordingCatalogueKeysInThreeScriptsEachTextWithItsReadMark {
  entries: {
    [k: string]: Row;
  };
}
export interface Row {
  roman: Cell;
  devanagari: Cell;
  gurmukhi: Cell;
}
export interface Cell {
  text: string;
  checkedBy: string;
  checkedAt: string;
}
