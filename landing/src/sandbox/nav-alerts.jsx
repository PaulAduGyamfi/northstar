import { useRouter } from "./navigation";
export function useNavAlerts() {
  return useRouter().alerts;
}
export function AlertDot({ label }) {
  return (
    <span className="alert-dot">
      <span className="visually-hidden">{label}</span>
    </span>
  );
}
