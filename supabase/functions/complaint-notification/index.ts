import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const recipient = Deno.env.get("COMPLAINT_EMAIL") || "sadradantwerpen@gmail.com";
    if (!resendApiKey) throw new Error("RESEND_API_KEY is not configured");

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const complaintId = body?.complaint_id;
    if (typeof complaintId !== "string") {
      return new Response(JSON.stringify({ error: "complaint_id is required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });
    const { data: complaint, error: complaintError } = await admin
      .from("complaints")
      .select("id, user_id, email, subject, message, created_at")
      .eq("id", complaintId)
      .single();

    if (complaintError || !complaint || complaint.user_id !== user.id) {
      return new Response(JSON.stringify({ error: "Complaint not found" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const safeSubject = String(complaint.subject).replace(/[\r\n]+/g, " ");
    const html = `
      <h2>Nieuwe klacht via Sad Rad</h2>
      <p><strong>Onderwerp:</strong> ${escapeHtml(safeSubject)}</p>
      <p><strong>Van:</strong> ${escapeHtml(complaint.email || user.email || "Onbekend")}</p>
      <p><strong>Datum:</strong> ${escapeHtml(complaint.created_at)}</p>
      <hr />
      <p style="white-space:pre-wrap">${escapeHtml(complaint.message)}</p>
      <p>Bekijk en behandel deze klacht in het beheerdersgedeelte van Sad Rad.</p>
    `;

    const mailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Sad Rad <onboarding@resend.dev>",
        to: [recipient],
        subject: `Nieuwe klacht: ${safeSubject}`,
        html,
        reply_to: complaint.email || undefined,
      }),
    });

    const mailResult = await mailResponse.json();
    if (!mailResponse.ok) {
      console.error("Resend error:", mailResult);
      throw new Error("Email provider rejected the message");
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error(error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Internal error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] as string);
}
