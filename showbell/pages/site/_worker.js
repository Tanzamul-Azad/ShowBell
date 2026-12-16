// Only the production site should collect credentials or serve this private app.
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== "https://showbell.pages.dev") {
      return Response.redirect("https://showbell.pages.dev/", 302);
    }
    return env.SHOWBELL.fetch(request);
  }
};
