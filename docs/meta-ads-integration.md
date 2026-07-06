# Meta Ads Integration

DoctorMarket ya tiene servicios backend para conectar Meta Ads cuando pegues credenciales.

## Variables requeridas

En `.env`:

```env
META_GRAPH_VERSION=v24.0
META_AD_ACCOUNT_ID=act_1234567890
META_ADS_ACCESS_TOKEN=EAAB...
META_DATE_PRESET=last_7d
```

## Permisos recomendados del token

Para lectura:

- `ads_read`
- `business_management` si necesitas listar assets del Business Manager

Para ejecución futura de cambios tácticos:

- `ads_management`

## Endpoints disponibles

Todos requieren sesión Firebase en DoctorMarket.

### Estado de configuración

`GET /api/integrations/meta/config`

Devuelve si hay token/ad account configurados, sin exponer el token.

### Probar conexión

`GET /api/integrations/meta/test`

Consulta el ad account en Meta Graph API.

### Preview normalizado

`GET /api/integrations/meta/campaigns?since=2026-04-01&until=2026-04-29`

Extrae campañas, ad sets, ads e insights, y los transforma al modelo interno de DoctorMarket sin persistir.

### Sincronizar

`POST /api/integrations/meta/sync`

Body opcional:

```json
{
  "since": "2026-04-01",
  "until": "2026-04-29",
  "timeIncrement": 1
}
```

Si MongoDB está activo, hace upsert de campañas Meta y regenera recomendaciones.
Si MongoDB no está activo, devuelve preview normalizado sin persistir.

## Métricas mapeadas

- spend
- impressions
- clicks
- ctr
- leads desde `actions`
- cpl desde `cost_per_action_type` o cálculo local
- conversionRate
- history diario con `time_increment=1`
