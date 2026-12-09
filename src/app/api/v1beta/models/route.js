import { PROVIDER_MODELS } from "@/shared/constants/models";
import { extractBearerToken, isClientKeyToken, validateClientKey } from "@/lib/auth/clientKeyAuth.js";
import { filterModelsForClientKey } from "@/lib/auth/clientModelGate.js";

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    }
  });
}

/**
 * GET /v1beta/models - Gemini compatible models list
 * Returns models in Gemini API format
 */
export async function GET(request) {
  try {
    const models = [];
    const seen = new Set();

    function addModel({ name, displayName, description, methods = ["generateContent"] }) {
      if (seen.has(name)) return;
      seen.add(name);
      models.push({
        name,
        displayName,
        description,
        supportedGenerationMethods: methods,
        inputTokenLimit: 128000,
        outputTokenLimit: 8192,
      });
    }
    
    for (const [provider, providerModels] of Object.entries(PROVIDER_MODELS)) {
      for (const model of providerModels) {
        addModel({
          name: `models/${provider}/${model.id}`,
          displayName: model.name || model.id,
          description: `${provider} model: ${model.name || model.id}`,
        });

        if (provider === "gemini") {
          addModel({
            name: `models/${model.id}`,
            displayName: model.name || model.id,
            description: `Gemini model: ${model.name || model.id}`,
            methods: ["generateContent", "streamGenerateContent"],
          });
        }
      }
    }

    let filteredModels = models;
    const token = request ? extractBearerToken(request) : null;
    if (isClientKeyToken(token)) {
      const auth = await validateClientKey(token, { skipRateLimit: true });
      if (!auth.valid) {
        return Response.json(
          { error: { message: auth.error, code: 401 } },
          { status: 401, headers: { "Access-Control-Allow-Origin": "*" } }
        );
      }
      if (auth.keyData) {
        filteredModels = await filterModelsForClientKey(models, auth.keyData);
      }
    }

    return Response.json({ models: filteredModels }, {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json(
      { error: { message: error.message } },
      { status: 500, headers: { "Access-Control-Allow-Origin": "*" } }
    );
  }
}
