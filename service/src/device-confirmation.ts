export type DeviceConfirmationMode =
  "TOKEN_PIN" | "APP_APPROVAL" | "MESSAGE_OTP";

// Public credential for the simulated token shown in the demo interface.
export const DEMO_TOKEN_PIN = "1234";

export function deviceConfirmationMode(method: string): DeviceConfirmationMode {
  if (method === "USB_TOKEN") return "TOKEN_PIN";
  if (method === "VNPT_SMARTCA") return "APP_APPROVAL";
  return "MESSAGE_OTP";
}
