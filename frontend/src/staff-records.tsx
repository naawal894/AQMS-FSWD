export type IncidentRecord = {
  id: number;
  city_id: number;
  description: string;
  latitude: number | null;
  longitude: number | null;
  status: "pending" | "investigating" | "resolved";
  created_at: string;
  updated_at: string | null;
};

export type RequisitionRecord = {
  id: number;
  region_id: number;
  resource_type: string;
  quantity: number;
  justification: string;
  status: "pending" | "approved" | "denied";
  admin_remark: string | null;
  reviewed_at: string | null;
  reviewed_by: number | null;
  created_at: string;
};
