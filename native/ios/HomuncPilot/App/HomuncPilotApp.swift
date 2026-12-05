// The pilot site's booking app, rebuilt native. Two planted faults, as on the web version: A, the Reserve button is
// 11 pt light grey (about 1.85:1) below a long policy; B, the form clears every field when the mobile number has
// spaces, as its own placeholder shows it.
import SwiftUI

@main
struct HomuncPilotApp: App {
    var body: some Scene { WindowGroup { ClassesView() } }
}

struct Session: Identifiable, Hashable { let id: Int; let name: String; let when: String; let teacher: String }

let SESSIONS = [
    Session(id: 1, name: "Morning flow", when: "Tuesday 7:00", teacher: "Ines"),
    Session(id: 2, name: "Gentle stretch", when: "Wednesday 12:30", teacher: "Tom"),
    Session(id: 3, name: "Evening restore", when: "Thursday 19:00", teacher: "Ines"),
]

struct ClassesView: View {
    var body: some View {
        NavigationStack {
            List(SESSIONS) { s in
                NavigationLink(value: s) {
                    VStack(alignment: .leading) { Text(s.name).font(.headline); Text("\(s.when) · \(s.teacher)").font(.subheadline) }
                }
            }
            .navigationTitle("This week's classes")
            .navigationDestination(for: Session.self) { BookingView(session: $0) }
        }
    }
}

struct BookingView: View {
    let session: Session
    @State private var name = ""
    @State private var email = ""
    @State private var mobile = ""
    @State private var error: String?
    @State private var booked = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("\(session.name), \(session.when)").font(.title2).bold()
                TextField("Your name", text: $name).textFieldStyle(.roundedBorder).accessibilityIdentifier("name")
                TextField("Email", text: $email).textFieldStyle(.roundedBorder).keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never).accessibilityIdentifier("email")
                TextField("Mobile, e.g. 07700 900123", text: $mobile).textFieldStyle(.roundedBorder).keyboardType(.phonePad)
                    .accessibilityIdentifier("mobile")
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
                Text(POLICY).font(.footnote).foregroundStyle(.secondary)
                // Fault A: small and faint, under the policy.
                Button("Reserve") { reserve() }
                    .font(.system(size: 11)).foregroundStyle(Color(white: 0.72)).accessibilityIdentifier("reserve")
                if booked { Text("You're booked. See you there.").font(.headline).accessibilityIdentifier("booked") }
            }
            .padding()
        }
        .navigationTitle("Book")
    }

    func reserve() {
        // Fault B: a mobile number with spaces is rejected, and every field is cleared with it.
        if mobile.contains(" ") || mobile.filter(\.isNumber).count < 10 {
            name = ""; email = ""; mobile = ""
            error = "Please enter a valid mobile number."
            return
        }
        error = nil
        booked = true
    }
}

let POLICY = """
Cancellation policy. You can cancel up to 12 hours before a class for a full credit. Later cancellations, and \
missed classes, use the credit. Arrive ten minutes early so the class can start on time; latecomers may be asked to \
wait for the next one. Bring water and a towel; mats are provided. If you have an injury, tell the teacher before \
the class begins. We may photograph classes for our website; tell the front desk if you'd rather not appear.
"""
