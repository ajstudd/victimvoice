import { useLocalSearchParams } from "expo-router";
import { ContactForm } from "../components/HomeScreens";
export default function Contact() {
  const { id, from } = useLocalSearchParams<{ id?: string; from?: string }>();
  const returnTo = from === "help" ? "/help" : from === "sos-setup" ? "/sos-setup" : undefined;
  return <ContactForm id={id} returnTo={returnTo} />;
}
