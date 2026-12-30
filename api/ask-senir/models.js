import handler from "../ask-senir.js";

export default async function modelsHandler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
  return handler(req, res);
}
