import AsyncStorage from '@react-native-async-storage/async-storage';

const SETTLEMENT_KEY_PREFIX = 'agent-settlement:';

export type LocalSettlementSelection = {
  wayId: string;
  agentFee: number;
};

function getSettlementKey(userId: string): string {
  return `${SETTLEMENT_KEY_PREFIX}${userId}`;
}

function isLocalSettlementSelection(value: unknown): value is LocalSettlementSelection {
  if (!value || typeof value !== 'object') return false;

  const selection = value as Record<string, unknown>;
  return typeof selection.wayId === 'string'
    && selection.wayId.length > 0
    && typeof selection.agentFee === 'number'
    && Number.isSafeInteger(selection.agentFee)
    && selection.agentFee >= 0;
}

export async function getLocalSettlementSelections(
  userId: string,
): Promise<LocalSettlementSelection[]> {
  const stored = await AsyncStorage.getItem(getSettlementKey(userId));
  if (stored === null) return [];

  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed) || !parsed.every(isLocalSettlementSelection)) {
    throw new Error('Locally saved settlement selection data is invalid.');
  }

  return parsed;
}

export async function retainLocalSettlementSelections(
  userId: string,
  eligibleWayIds: ReadonlySet<string>,
): Promise<LocalSettlementSelection[]> {
  const selections = await getLocalSettlementSelections(userId);
  const retained = selections.filter((selection) => eligibleWayIds.has(selection.wayId));

  if (retained.length !== selections.length) {
    await AsyncStorage.setItem(getSettlementKey(userId), JSON.stringify(retained));
  }

  return retained;
}

export async function saveLocalSettlementFee(
  userId: string,
  wayId: string,
  agentFee: number,
): Promise<LocalSettlementSelection[]> {
  if (!wayId || !Number.isSafeInteger(agentFee) || agentFee < 0) {
    throw new Error('Way ID or agent fee is invalid.');
  }

  const selections = await getLocalSettlementSelections(userId);
  const nextSelections = [
    ...selections.filter((selection) => selection.wayId !== wayId),
    { wayId, agentFee },
  ];

  await AsyncStorage.setItem(getSettlementKey(userId), JSON.stringify(nextSelections));
  return nextSelections;
}

export async function removeLocalSettlementSelection(
  userId: string,
  wayId: string,
): Promise<LocalSettlementSelection[]> {
  const selections = await getLocalSettlementSelections(userId);
  const nextSelections = selections.filter((selection) => selection.wayId !== wayId);

  if (nextSelections.length === selections.length) return selections;

  await AsyncStorage.setItem(getSettlementKey(userId), JSON.stringify(nextSelections));
  return nextSelections;
}

export async function clearLocalSettlementSelections(
  userId: string,
): Promise<LocalSettlementSelection[]> {
  await AsyncStorage.setItem(getSettlementKey(userId), JSON.stringify([]));
  return [];
}
