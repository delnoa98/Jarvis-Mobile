/** Jarvis's Home Screen / Lock Screen / StandBy widget and Control Center button. No App Group needed: the widget
 * reads the brain's public /glance (weather + PC status only). */
/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'widget',
  name: 'JarvisWidget',
  displayName: 'Jarvis',
  bundleIdentifier: '.widget',
  deploymentTarget: '26.0',
  frameworks: ['SwiftUI', 'WidgetKit', 'AppIntents'],
  colors: { $accent: '#2FB6FF', $widgetBackground: '#05070D' },
  images: { orb: '../../assets/liveActivity/orb_lit.png' },
};
