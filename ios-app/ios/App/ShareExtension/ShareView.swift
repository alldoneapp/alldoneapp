import SwiftUI

struct ShareView: View {
    @ObservedObject var model: ShareModel
    let cancel: () -> Void
    @FocusState private var isTitleFocused: Bool

    private var isEditing: Bool { model.phase == .editing }

    var body: some View {
        NavigationView {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    form
                    if !model.files.isEmpty { fileList }
                    hint
                }
                .padding(16)
            }
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
            .navigationTitle("New task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: cancel).disabled(model.phase == .sending || model.phase == .done)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if model.phase == .sending {
                        ProgressView()
                    } else {
                        Button("Add", action: send).disabled(!model.canSend)
                    }
                }
            }
        }
        .navigationViewStyle(.stack)
        .tint(.alldoneBlue)
        .overlay { if model.phase == .done { confirmation } }
        .animation(.default, value: model.phase)
        .onChange(of: model.phase) { phase in
            if phase == .editing, model.isSignedIn { isTitleFocused = true }
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 0) {
            GrowingTextField(prompt: titlePrompt, text: $model.title)
                .font(.body.weight(.medium))
                .focused($isTitleFocused)
                .submitLabel(.done)
                .onSubmit(send)
                .onChange(of: model.title) { [old = model.title] new in
                    // A growing field takes Return as a line break; here it adds the task.
                    guard new.count == old.count + 1, new.contains(where: \.isNewline) else { return }
                    model.title = old
                    send()
                }
                .padding(14)
            Divider().padding(.leading, 14)
            GrowingTextField(prompt: "Note", text: $model.note)
                .font(.subheadline)
                .padding(14)
            if let link = model.link {
                Divider().padding(.leading, 14)
                Label(link, systemImage: "link")
                    .font(.footnote)
                    .foregroundColor(.alldoneBlue)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .padding(14)
            }
        }
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .disabled(!isEditing)
        .redacted(reason: model.phase == .loading ? .placeholder : [])
    }

    private var titlePrompt: LocalizedStringKey {
        model.link != nil || !model.files.isEmpty ? "Title (optional)" : "What needs to be done?"
    }

    private var fileList: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 12) {
                ForEach(model.files) { file in
                    FileTile(file: file) { model.remove(file) }
                }
            }
            .padding(.top, 8)
            .padding(.horizontal, 16)
        }
        .padding(.horizontal, -16)
        .disabled(!isEditing)
    }

    @ViewBuilder private var hint: some View {
        Group {
            if !model.isSignedIn {
                Label("Open Alldone once while signed in, then share again.", systemImage: "person.crop.circle.badge.exclamationmark")
            } else if let problem = model.problem {
                Label(problem, systemImage: "exclamationmark.triangle")
            } else {
                Label("Alldone picks the project for you.", systemImage: "folder")
            }
        }
        .font(.footnote)
        .foregroundColor(.secondary)
        .padding(.horizontal, 4)
    }

    private var confirmation: some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark.circle.fill").font(.system(size: 52)).foregroundColor(.alldoneBlue)
            Text("Task added").font(.headline)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemGroupedBackground).ignoresSafeArea())
        .accessibilityElement(children: .combine)
    }

    private func send() {
        guard model.canSend else { return }
        isTitleFocused = false
        Task { await model.send() }
    }
}

private struct FileTile: View {
    let file: SharedFile
    let remove: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            Group {
                if let thumbnail = file.thumbnail {
                    Image(uiImage: thumbnail).resizable().scaledToFill()
                } else {
                    Image(systemName: "doc.text").font(.title).foregroundColor(.alldoneBlue)
                }
            }
            .frame(width: 84, height: 84)
            .background(Color(.secondarySystemGroupedBackground))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(alignment: .topTrailing) {
                Button(action: remove) {
                    Image(systemName: "xmark.circle.fill")
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, Color(.systemGray))
                        .font(.title3)
                }
                .offset(x: 8, y: -8)
                .accessibilityLabel("Remove \(file.name)")
            }
            Text(file.name).font(.caption2).foregroundColor(.secondary).lineLimit(1).truncationMode(.middle)
        }
        .frame(width: 92)
    }
}

private struct GrowingTextField: View {
    let prompt: LocalizedStringKey
    @Binding var text: String

    var body: some View {
        if #available(iOS 16.0, *) {
            TextField(prompt, text: $text, axis: .vertical).lineLimit(1...6)
        } else {
            TextField(prompt, text: $text)
        }
    }
}

private extension Color {
    static let alldoneBlue = Color(red: 0, green: 127 / 255, blue: 1)
}
