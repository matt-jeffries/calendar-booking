import ManageBooking from "@/components/manage-booking";
import { getBookingConfig } from "@/lib/runtime-config";
import { toBookingUiConfig } from "@/lib/booking-config";

type ManageSearchParams = Promise<{ owner?: string | string[]; action?: string | string[] }>;

export default async function ManagePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: ManageSearchParams }) {
  const { owner, action } = await searchParams;
  const ownerKey = typeof owner === "string" && /^[0-9a-f]{64}$/.test(owner) ? owner : null;
  const initialAction = action === "reschedule" || action === "cancel" ? action : null;
  return <ManageBooking token={(await params).token} ownerKey={ownerKey} initialAction={initialAction} config={toBookingUiConfig(getBookingConfig())} />;
}
