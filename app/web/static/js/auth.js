const form = document.querySelector("#authForm");
if (form) {
  const message = document.querySelector("#formMessage");
  const button = form.querySelector("button[type=submit], button:not([type])");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    message.textContent = "";
    button.disabled = true;
    try {
      const csrfResponse = await fetch("/api/v1/auth/csrf", { cache: "no-store" });
      const csrfData = await csrfResponse.json();
      if (!csrfResponse.ok) throw new Error(csrfData.detail || "Could not start sign-in.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (form.dataset.mode === "register" && !values.invite_code) {
        values.sector_ids = [...new FormData(form).getAll("sector_ids")];
        if (!values.sector_ids.length) throw new Error("Choose at least one sector for your farm.");
      }
      for (const optional of ["email", "phone", "invite_code"]) {
        if (values[optional] === "") delete values[optional];
      }
      const response = await fetch(form.dataset.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfData.csrf_token },
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Could not save your account.");
      if (form.dataset.mode === "forgot") {
        message.textContent = result.message || "If that account has an email address, a reset link will be sent.";
        button.disabled = false;
        return;
      }
      if (form.dataset.mode === "reset") {
        message.textContent = "Password updated. Sending you to sign in…";
        location.assign("/sign-in");
        return;
      }
      const params = new URLSearchParams(location.search);
      const requested = params.get("next") || "/";
      const destination = new URL(requested, location.origin);
      if (destination.origin !== location.origin) destination.href = new URL("/", location.origin).href;
      if (result.farm_id) destination.searchParams.set("farm_id", result.farm_id);
      location.assign(destination.pathname + destination.search + destination.hash);
    } catch (error) {
      message.textContent = error.message || "Could not connect. Please try again.";
      button.disabled = false;
    }
  });
}
