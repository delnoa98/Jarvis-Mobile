import AppIntents
import EventKit
import SwiftUI
import WidgetKit

// The brain's public summary: weather and whether PC Jarvis is online. Nothing private.
private let glanceURL = URL(string: "https://jarvis-mobile.delnoa98.workers.dev/glance")!
private let talkURL = URL(string: "jarvis://talk")!

struct Glance: Decodable {
  struct Weather: Decodable { let temp: Int; let sky: String; let high: Int; let low: Int }
  let weather: Weather?
  let pc: Bool
}

struct Appointment {
  let title: String
  let start: Date
  let place: String?
}

struct JarvisEntry: TimelineEntry {
  let date: Date
  let glance: Glance?
  var next: Appointment? = nil
}

/// The next appointment today or tomorrow from the phone's calendar (BuilderPrime syncs in through Google Calendar).
/// Uses the Jarvis app's calendar permission; shows nothing if it hasn't been given.
func nextAppointment() -> Appointment? {
  let status = EKEventStore.authorizationStatus(for: .event)
  guard status == .fullAccess else { return nil }
  let store = EKEventStore()
  let now = Date()
  let end = Calendar.current.date(byAdding: .hour, value: 36, to: now)!
  let pred = store.predicateForEvents(withStart: now.addingTimeInterval(-10 * 60), end: end, calendars: nil)
  let next = store.events(matching: pred).filter { !$0.isAllDay && $0.startDate > now.addingTimeInterval(-10 * 60) }
    .sorted { $0.startDate < $1.startDate }.first
  guard let e = next else { return nil }
  return Appointment(title: e.title ?? "Appointment", start: e.startDate, place: e.location)
}

struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> JarvisEntry { JarvisEntry(date: .now, glance: nil) }

  func getSnapshot(in context: Context, completion: @escaping (JarvisEntry) -> Void) {
    load { completion(JarvisEntry(date: .now, glance: $0, next: nextAppointment())) }
  }

  // Battery: refresh every 30 minutes at most (iOS may space it out more).
  func getTimeline(in context: Context, completion: @escaping (Timeline<JarvisEntry>) -> Void) {
    load { glance in
      let next = nextAppointment()
      let entry = JarvisEntry(date: .now, glance: glance, next: next)
      // Refresh in 30 minutes, or just after the next appointment starts, whichever is sooner.
      var refresh = Date.now.addingTimeInterval(30 * 60)
      if let start = next?.start, start > .now, start < refresh { refresh = start.addingTimeInterval(60) }
      completion(Timeline(entries: [entry], policy: .after(refresh)))
    }
  }

  private func load(_ done: @escaping (Glance?) -> Void) {
    var req = URLRequest(url: glanceURL, timeoutInterval: 8)
    req.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: req) { data, _, _ in
      done(data.flatMap { try? JSONDecoder().decode(Glance.self, from: $0) })
    }.resume()
  }
}

struct JarvisWidgetView: View {
  @Environment(\.widgetFamily) var family
  let entry: JarvisEntry

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "waveform.circle.fill").font(.title)
      }
    case .accessoryRectangular:
      if let n = entry.next {
        VStack(alignment: .leading, spacing: 1) {
          Text("NEXT · \(n.start.formatted(date: .omitted, time: .shortened))").font(.caption2).bold()
          Text(n.title).font(.headline).lineLimit(1)
          if let p = n.place, !p.isEmpty { Text(p).font(.caption2).lineLimit(1) }
        }
      } else {
        VStack(alignment: .leading, spacing: 2) {
          Text("JARVIS").font(.headline)
          Text("Nothing booked · tap to talk").font(.caption)
          if let w = entry.glance?.weather { Text("\(w.temp)° \(w.sky)").font(.caption2) }
        }
      }
    case .accessoryInline:
      if let n = entry.next {
        Text("\(n.start.formatted(date: .omitted, time: .shortened)) · \(n.title)")
      } else {
        Text("Jarvis · tap to talk")
      }
    default:
      VStack(alignment: .leading, spacing: 6) {
        HStack {
          Image("orb").resizable().frame(width: 34, height: 34)
          Text("JARVIS").font(.system(size: 15, weight: .semibold)).tracking(3).foregroundStyle(Color("$accent"))
          Spacer()
        }
        Spacer(minLength: 0)
        if let w = entry.glance?.weather {
          Text("\(w.temp)°").font(.system(size: family == .systemSmall ? 34 : 40, weight: .thin)).foregroundStyle(.white)
          Text("\(w.sky.capitalized) · H \(w.high)° L \(w.low)°").font(.caption).foregroundStyle(.secondary)
        } else {
          Text("Tap to talk").font(.title3).foregroundStyle(.white)
        }
        if family == .systemMedium, let n = entry.next {
          Text("Next: \(n.start.formatted(date: .omitted, time: .shortened)) · \(n.title)").font(.caption).foregroundStyle(.white).lineLimit(1)
        }
        HStack(spacing: 4) {
          Circle().fill(entry.glance?.pc == true ? Color.green : Color.gray).frame(width: 6, height: 6)
          Text(entry.glance?.pc == true ? "PC Jarvis online" : "PC Jarvis offline").font(.caption2).foregroundStyle(.secondary)
        }
      }
    }
  }
}

struct JarvisWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "JarvisWidget", provider: Provider()) { entry in
      JarvisWidgetView(entry: entry)
        .containerBackground(Color("$widgetBackground"), for: .widget)
        .widgetURL(talkURL)
    }
    .configurationDisplayName("Jarvis")
    .description("Tap to talk to Jarvis. Shows your next appointment, the weather and whether PC Jarvis is online. Works on the Lock Screen and in StandBy.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

// Control Center, Lock Screen and Action Button control: opens Jarvis listening.
struct JarvisControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "com.kaisailabs.jarvis.talk") {
      ControlWidgetButton(action: OpenJarvisIntent()) {
        Label("Jarvis", systemImage: "waveform.circle.fill")
      }
    }
    .displayName("Talk to Jarvis")
    .description("Opens Jarvis ready to listen.")
  }
}

struct OpenJarvisIntent: AppIntent {
  static let title: LocalizedStringResource = "Talk to Jarvis"
  static let openAppWhenRun = true

  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(talkURL))
  }
}

@main
struct JarvisWidgets: WidgetBundle {
  var body: some Widget {
    JarvisWidget()
    JarvisControl()
  }
}
