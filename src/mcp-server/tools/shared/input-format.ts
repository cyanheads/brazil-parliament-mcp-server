/**
 * @fileoverview Public lexical formats shared across the tool inputs.
 * @module mcp-server/tools/shared/input-format
 */
import { z } from '@cyanheads/mcp-ts-core';

/** Reads a blank string as an omitted field, then validates any other value with `schema`. */
export const blankAsOmitted = <T extends z.ZodType<string>>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), schema.optional());

/** A calendar day spelling or a blank optional form field. Services validate calendar bounds. */
export const optionalDayInput = z
  .string()
  .regex(/^\s*(?:[0-9]{4}-[0-9]{2}-[0-9]{2})?\s*$/)
  .optional();

/** A positive decimal identifier or a blank optional form field. */
export const optionalDecimalInput = z
  .string()
  .regex(/^\s*(?:0*[1-9][0-9]*)?\s*$/)
  .optional();
