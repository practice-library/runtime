/* Generated from schema/registration.schema.json by scripts/types.mjs; do not edit. */

export type Id = string;
export type Name = string;

export interface APackSRegistrationOneRowOfTheLaneRegistry {
  lane: Id;
  vertical: Id;
  packId: string;
  joinChoice: Id;
  grantSku: Name;
  verbs: string[];
  helpKey: Name;
  flowAliases: {
    [k: string]: string[];
  };
  sensitivity: Name;
  join?: {
    vertical: Id;
    labelKey: Name;
    nameAskKey: Name;
    order: number;
  };
}
