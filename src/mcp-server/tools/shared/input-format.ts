/**
 * @fileoverview Public lexical formats shared by the bill and vote tools.
 * @module mcp-server/tools/shared/input-format
 */
import { z } from '@cyanheads/mcp-ts-core';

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
