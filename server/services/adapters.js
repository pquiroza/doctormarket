import { createPausedSearchCampaignFromRecommendation } from "./google/googleAdsClient.js";

export async function executePlatformAction(recommendation, context = {}) {
  const action = recommendation.action || {};

  if (recommendation.platform === "Google Ads") {
    if (action.type === "review_structured_campaign_improvement") {
      return createPausedSearchCampaignFromRecommendation(recommendation, context.account || {});
    }

    return {
      ok: false,
      dryRun: true,
      platform: recommendation.platform,
      executedAction: action.type,
      target: action.target,
      providerMessage: "Acción Google Ads aún no implementada para este tipo de recomendación."
    };
  }

  return {
    ok: true,
    dryRun: true,
    platform: recommendation.platform,
    executedAction: action.type,
    target: action.target,
    providerMessage: "Recomendación enviada a flujo de Meta Ads en modo revisión. La ejecución real vía Marketing API queda pendiente de habilitar reglas de seguridad."
  };
}
