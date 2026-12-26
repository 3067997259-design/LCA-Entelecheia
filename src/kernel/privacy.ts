import type { EntityId, EntityState, ScalarValue } from '../types.ts';
import { hasPrivateMarker, isPrivateVKey, type Draft } from './store.ts';

/** A missing owner allows ordinary use, but never grants access to a marked secret. */
export function allowsDisclosure(draft: Draft, entity: EntityState, audience: readonly EntityId[]): boolean {
  const recipient = entity.v.privateTo;
  if (typeof recipient === 'string' && recipient.length > 0) {
    return audience.length > 0 && audience.every((id) => id === recipient);
  }
  if (!hasPrivateMarker(entity)) return true;
  if (!audience.length) return false;
  const controller = draft.first('owner', entity.id) ?? draft.first('held', entity.id);
  return audience.every((id) =>
    id === controller || draft.links('permit', entity.id, id).length > 0
  );
}

export function publicTraits(values: Record<string, ScalarValue> = {}): Record<string, ScalarValue> {
  if (values.private === true || values.secret === true || values.privateTo) return {};
  return Object.fromEntries(Object.entries(values).filter(([key]) => !isPrivateVKey(key)));
}
