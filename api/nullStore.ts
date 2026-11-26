/**
 * Stateless store adapter — the deployment has no durable calibration state.
 *
 * Design: the browser computes the calibration reference code (LC2-…) from the
 * photographed reference card, and that code carries the calibration itself.
 * `/v1/public/preset` and `/v1/public/correct` re-derive and re-verify the
 * matrix from the code's embedded evidence, so no profile, revision or
 * idempotency row has to exist anywhere for images to be processed.
 *
 * This adapter keeps the server's type contract intact while making that
 * explicit: it answers readiness (`ping`) and refuses every read or write with
 * an `UNAVAILABLE` store error. The API layer short-circuits the bearer-key
 * routes with `501 PERSISTENCE_DISABLED` before a call can reach these methods,
 * so a disabled store never surfaces as an opaque 503.
 */

import {
  StoreError,
  type CalibrationStoreAdapter,
  type ProfileDetail,
  type ProfileSummary,
  type RevisionDraft,
  type StoreWriteOptions,
  type StoredRevision,
} from './storeContract';

export const PERSISTENCE_DISABLED_MESSAGE =
  'Durable calibration storage is disabled in this deployment (COLOR_DB_BACKEND=none). ' +
  'Process images through /v1/public/preset and /v1/public/correct with a browser-computed colour code.';

export const NULL_STORE_DESCRIPTION =
  'disabled (stateless: colour codes carry their own calibration)';

function disabled(): never {
  throw new StoreError('UNAVAILABLE', PERSISTENCE_DISABLED_MESSAGE);
}

/** The subset of the contract a stateless deployment needs. */
export interface StatelessStore extends CalibrationStoreAdapter {
  readonly kind: 'none';
}

export function nullStore(): StatelessStore {
  const createProfile = async (
    _name: string,
    _draft: RevisionDraft,
    _options?: StoreWriteOptions
  ): Promise<{ profile: ProfileSummary; revision: StoredRevision }> => disabled();
  const appendRevision = async (
    _profileId: string,
    _draft: RevisionDraft,
    _options?: StoreWriteOptions
  ): Promise<StoredRevision> => disabled();
  const listProfiles = async (_limit?: number): Promise<ProfileSummary[]> => disabled();
  const getProfile = async (_id: string): Promise<ProfileDetail | null> => disabled();
  const getRevision = async (_profileId: string, _revision: number): Promise<StoredRevision | null> =>
    disabled();

  return {
    kind: 'none',
    description: NULL_STORE_DESCRIPTION,
    // Readiness in this mode means "the API answers and the image engine is
    // loaded", which is exactly what a database-less deployment can promise.
    ping: async () => {},
    close: async () => {},
    countProfiles: async () => disabled(),
    createProfile,
    appendRevision,
    listProfiles,
    getProfile,
    getRevision,
  };
}

/** True when this server was started without any durable store. */
export function isStateless(store: CalibrationStoreAdapter): boolean {
  return store.kind === 'none';
}
