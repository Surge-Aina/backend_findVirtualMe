require("dotenv").config();
if (process.env.DNS_FIX === 'true') {
  const dns = require('dns');
  dns.setServers(['8.8.8.8', '8.8.4.4']);
}
const connectDB = require("./shared/utils/db");
const app = require("./index");
const { startOrphanImageGcCron } = require("./modules/media/gcOrphanImages");
const { startWebhookSweeper } = require("./modules/public-api/webhookDelivery");
const {
  isSharedAdminIntegrationsModuleEnabled,
} = require("./shared/config/sharedAdminIntegrations");
const {
  startSharedAdminIntegrationsDeliverySweeper,
} = require("./modules/shared-admin/integrations/integrationsDelivery");
const {
  ensureAccountsCreatedFromOwnerIndex,
} = require("./modules/account-teams/ensureAccountsCreatedFromOwnerIndex");
const {
  startOrderPaymentsLedgerMigration,
} = require("./modules/shared-admin/orderPaymentsLedgerStartup");
const {
  startCustomerIdentityNormalization,
} = require("./modules/shared-admin/customerIdentityStartup");
const {
  startAccountingOrderTimestampBackfill,
} = require("./modules/shared-admin/accountingStartup");
const {
  startMembershipUserPartialUniqueIndex,
} = require("./modules/shared-admin/membershipIndexStartup");

const PORT = process.env.PORT;
connectDB()
  .then(() => {
    void ensureAccountsCreatedFromOwnerIndex();
    startOrderPaymentsLedgerMigration();
    startCustomerIdentityNormalization();
    startAccountingOrderTimestampBackfill();
    startMembershipUserPartialUniqueIndex();
    startOrphanImageGcCron();
    startWebhookSweeper();
    if (isSharedAdminIntegrationsModuleEnabled()) {
      startSharedAdminIntegrationsDeliverySweeper();
    }
    app.listen(PORT, () => {
      console.log(`listening on PORT:${PORT}`);
    });
  })
  .catch(() => {
    console.error("Database connection failed");
  });
