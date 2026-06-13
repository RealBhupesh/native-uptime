import { describe, expect, it } from "vitest";
import { D1Repository } from "../src/worker/db/repository";

describe("D1 repository contract", () => {
  it("exposes site, check, discovery, incident, journey, notification, and retention operations", () => {
    const methods = [
      "listSites",
      "getSiteDetail",
      "createSite",
      "updateSite",
      "deleteSite",
      "listDueHttpChecks",
      "createHttpCheck",
      "updateHttpCheck",
      "deleteHttpCheck",
      "recordHttpCheckResult",
      "createDiscoveryRun",
      "completeDiscoveryRun",
      "upsertDiscoveryCandidate",
      "listDiscoveryCandidates",
      "getOpenSiteIncident",
      "openSiteIncident",
      "joinIncidentCheck",
      "recoverIncidentCheck",
      "closeSiteIncident",
      "listJourneys",
      "createJourney",
      "replaceJourneySteps",
      "recordJourneyResult",
      "createNotification",
      "updateNotification",
      "createOperationalWarning",
      "deleteExpiredSiteData",
    ];

    for (const method of methods) {
      expect(typeof D1Repository.prototype[method as keyof D1Repository]).toBe("function");
    }
  });
});

