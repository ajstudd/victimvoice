import { Linking, Platform } from "react-native";
import * as Location from "expo-location";
import { helpMessage, smsComposerUrl } from "./help-message";
import { freshSosLocation } from "../../../shared/sos";
export async function openCall(phone: string) {
  await Linking.openURL("tel:" + phone);
}
export async function currentLocation() {
  if (!(await requestLocationAccess()))
    throw new Error(
      "Location is off. You can still call or send a message without it.",
    );
  return withLocationTimeout(async () => toLocation(await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  })), 10000);
}
export async function requestLocationAccess() {
  return (await Location.requestForegroundPermissionsAsync()).granted;
}
export async function trySosLocation(timeoutMs: number) {
  try {
    return await withLocationTimeout(async () => {
      if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        mayShowUserSettingsDialog: false,
      });
      return freshSosLocation(toLocation(position));
    }, timeoutMs);
  } catch {
    return null;
  }
}
function toLocation(position: Location.LocationObject) {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    timestamp: position.timestamp,
  };
}
async function withLocationTimeout<T>(read: () => Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Could not get a fresh location. Try again or continue without it.",
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
export async function composeHelp(
  phones: string[],
  location?: ReturnType<typeof toLocation>,
  test = false,
) {
  const text = helpMessage(location, test);
  try {
    await Linking.openURL(smsComposerUrl(phones, text, Platform.OS));
  } catch {
    throw new Error(
      "The SMS app could not open on this device. Use the installed Android app or call a trusted contact.",
    );
  }
}
