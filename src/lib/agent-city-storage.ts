import AsyncStorage from '@react-native-async-storage/async-storage';

const AGENT_CITY_KEY_PREFIX = 'agent-city:';

function getAgentCityKey(userId: string): string {
  return `${AGENT_CITY_KEY_PREFIX}${userId}`;
}

export async function storeAgentCity(userId: string, city: string | null): Promise<void> {
  const key = getAgentCityKey(userId);
  const normalizedCity = city?.trim();

  if (normalizedCity) {
    await AsyncStorage.setItem(key, normalizedCity);
  } else {
    await AsyncStorage.removeItem(key);
  }
}

export async function getStoredAgentCity(userId: string): Promise<string | null> {
  const city = await AsyncStorage.getItem(getAgentCityKey(userId));
  return city?.trim() || null;
}
