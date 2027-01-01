import WebKit

/// Sirve Gastópolis desde dentro de la app: la carpeta `dist` del paquete, en gastopolis://localhost.
///
/// Esa dirección es el «origen» al que iOS ata los datos guardados (IndexedDB). Si cambia, la app arranca vacía: no se toca.
final class BundledSite: NSObject, WKURLSchemeHandler {
    static let scheme = "gastopolis"
    static let home = URL(string: "gastopolis://localhost/")!

    private static let types = [
        "css": "text/css; charset=utf-8",
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "png": "image/png",
        "svg": "image/svg+xml",
        "webmanifest": "application/manifest+json",
        "woff2": "font/woff2",
    ]

    private let root = Bundle.main.bundleURL.appendingPathComponent("dist", isDirectory: true).standardizedFileURL

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let path = url.path.isEmpty || url.path == "/" ? "index.html" : url.path
        let file = root.appendingPathComponent(path).standardizedFileURL
        // Con «..» no se sale de la carpeta.
        let data = file.path.hasPrefix(root.path + "/") ? try? Data(contentsOf: file, options: .mappedIfSafe) : nil
        let response = HTTPURLResponse(
            url: url,
            statusCode: data == nil ? 404 : 200,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": Self.types[file.pathExtension] ?? "application/octet-stream"]
        )!
        task.didReceive(response)
        task.didReceive(data ?? Data())
        task.didFinish()
    }

    /// Cada archivo se entrega entero en `start`: nunca queda nada a medias que parar.
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
