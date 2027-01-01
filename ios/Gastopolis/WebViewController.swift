import UIKit
import WebKit

/// La única pantalla: Gastópolis a pantalla completa, servida desde dentro de la app. No carga nada de fuera.
final class WebViewController: UIViewController {
    private var webView: WKWebView!
    private var themeObserver: NSKeyValueObservation?
    private var isLight = false

    override var preferredStatusBarStyle: UIStatusBarStyle { isLight ? .darkContent : .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(BundledSite(), forURLScheme: BundledSite.scheme)
        configuration.userContentController.addScriptMessageHandler(FileSharing(presenter: self), contentWorld: .page, name: "gastopolis")

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsLinkPreview = false
        // Hasta que pinta, se ve el fondo de la app y no un destello blanco.
        webView.isOpaque = false
        // La web llega hasta los bordes y deja ella los márgenes (`safe-area-inset`); lo que se desplaza es su contenido.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false

        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        themeObserver = webView.observe(\.themeColor, options: .initial) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.followTheme() }
        }
        webView.load(URLRequest(url: BundledSite.home))
    }

    /// Lo que el iPhone saca por encima (compartir, elegir un archivo, avisos) va del color de la app, no del iPhone.
    override func present(_ viewControllerToPresent: UIViewController, animated flag: Bool, completion: (() -> Void)? = nil) {
        viewControllerToPresent.overrideUserInterfaceStyle = isLight ? .light : .dark
        super.present(viewControllerToPresent, animated: flag, completion: completion)
    }

    /// El fondo y la barra de estado siguen al tema elegido en la app (`theme-color`), no al del iPhone.
    private func followTheme() {
        let color = webView.themeColor ?? UIColor(named: "LaunchBackground")
        view.backgroundColor = color
        webView.underPageBackgroundColor = color
        var white: CGFloat = 0
        color?.getWhite(&white, alpha: nil)
        isLight = white > 0.5
        setNeedsStatusBarAppearanceUpdate()
    }
}

extension WebViewController: WKNavigationDelegate {
    /// Solo se navega dentro de la propia app; cualquier otra dirección se bloquea.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        navigationAction.request.url?.scheme == BundledSite.scheme ? .allow : .cancel
    }

    /// Con la app en segundo plano, iOS puede cerrar el proceso de la web: sin esto, al volver quedaría en blanco.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
}

extension WebViewController: WKUIDelegate {
    /// `confirm()`: sin esto respondería siempre que no, sin preguntar nada.
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { continuation in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in continuation.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "Aceptar", style: .default) { _ in continuation.resume(returning: true) })
            present(alert, animated: true)
        }
    }
}
