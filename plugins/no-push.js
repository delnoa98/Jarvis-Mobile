// Jarvis only makes notifications on the phone, so it needs no push entitlement. A free Apple ID can't sign apps
// that ask for one, so strip it (expo-notifications adds it).
const { withEntitlementsPlist } = require('expo/config-plugins');

module.exports = (config) =>
  withEntitlementsPlist(config, (c) => {
    delete c.modResults['aps-environment'];
    return c;
  });
