/**
 * User-saved speaking scenarios (kept in localStorage on this device only).
 *
 * Each saved scenario is a display name plus the frozen five ScenarioParams
 * fields (PROJECT_CONTRACT.md 4.5). Saving one never touches the contract or
 * the backend; tapping a saved tile fills the form exactly like a preset.
 */

import { normalizeScenarioParams, paramsEqual } from './scenarios.js';

const STORAGE_KEY = 'speakloop.scenarios.v1';
export const MAX_CUSTOM_SCENARIOS = 12;
export const CUSTOM_NAME_MAX = 16;

function readList() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === 'string' && item.id)
      .map((item) => {
        const name = String(item.name || '').trim().slice(0, CUSTOM_NAME_MAX);
        return {
          id: item.id,
          name: name || '我的场景',
          params: normalizeScenarioParams(item.params),
          createdAt: Number(item.createdAt) || Date.now(),
          updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
        };
      })
      .filter((item) => item.name)
      .slice(0, MAX_CUSTOM_SCENARIOS);
  } catch (_) {
    return [];
  }
}

function writeList(list) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch (_) {
    return false;
  }
}

/** Saved scenarios, newest first. */
export function listCustomScenarios() {
  return readList();
}

/**
 * Save the current five-field scenario under a name. Saving an existing name
 * updates that entry's values instead of creating a duplicate.
 */
export function saveCustomScenario(name, params) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, CUSTOM_NAME_MAX);
  if (!clean) return { ok: false, error: 'EMPTY_NAME', list: readList() };
  const list = readList();
  const index = list.findIndex((item) => item.name === clean);
  const now = Date.now();
  const normalized = normalizeScenarioParams(params);
  let record;
  let updated = false;
  if (index >= 0) {
    record = {
      ...list[index],
      params: normalized,
      updatedAt: now,
    };
    list[index] = record;
    updated = true;
  } else {
    if (list.length >= MAX_CUSTOM_SCENARIOS) {
      return { ok: false, error: 'FULL', list };
    }
    record = {
      id: `scn-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      params: normalized,
      createdAt: now,
      updatedAt: now,
    };
    list.unshift(record);
  }
  if (!writeList(list)) return { ok: false, error: 'STORE_FAILED', list };
  return { ok: true, scenario: record, updated, list };
}

/** Remove one saved scenario by id. */
export function removeCustomScenario(id) {
  const list = readList();
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) return { ok: true, list };
  if (!writeList(next)) return { ok: false, error: 'STORE_FAILED', list };
  return { ok: true, list: next };
}

/** Saved scenario whose values equal `params`, or null. */
export function findCustomScenarioByParams(params) {
  if (!params) return null;
  return readList().find((item) => paramsEqual(item.params, params)) || null;
}
