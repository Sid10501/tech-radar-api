import { defineRailway, project, service, volume } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "tech-radar-api";
export default defineRailway(() => {
  const data = volume("tech-radar-api-volume", {
    region: "asia-southeast1-eqsg3a",
    sizeMB: 5000,
  });
  const techRadarApi = service("tech-radar-api", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    start: "node dist/src/server.js",
    healthcheck: "/healthz",
    healthcheckTimeout: 120,
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 3 },
    replicas: { "asia-southeast1-eqsg3a": 1 },
    volumeMounts: { "/data": data },
  });

  return project("tech-radar-api", {
    // CLI 5.77.2 supports this policy; railway 3.20.3 has not published its type yet.
    // @ts-expect-error Keep dashboard secrets unmanaged until the SDK catches up.
    variables: { managed: false },
    resources: [techRadarApi, data],
  });
});
