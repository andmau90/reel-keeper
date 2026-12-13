/* global Ext, SYNO, window */
// Pannello nativo DSM per gestire il servizio ReelKeeper (stato, impostazioni,
// log, riavvio). L'interfaccia web resta servita dal pacchetto.
Ext.define('SYNO.SDS.ReelKeeper.AppInstance', {
  extend: 'SYNO.SDS.AppInstance',
  appWindowName: 'SYNO.SDS.ReelKeeper.AppWindow',
});

Ext.define('SYNO.SDS.ReelKeeper.AppWindow', {
  extend: 'SYNO.SDS.AppWindow',
  constructor: function (config) {
    var bridge = '/webman/3rdparty/ReelKeeper/reelkeeper.cgi';
    var statusText = {
      running: 'In esecuzione',
      starting: 'Avvio in corso',
      configuration_required: 'Configurazione richiesta',
      error: 'Errore',
      stopped: 'Arrestato',
    };
    var encode = Ext.util.Format.htmlEncode;
    var ux = SYNO.ux || {};
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    var self = this;
    var lastStatus = '';
    var lastLog = null;
    var polling = false;
    var timer = null;
    var selectableStyle =
      'user-select:text;-webkit-user-select:text;-moz-user-select:text;cursor:text';
    function selectable(html) {
      return '<span style="' + selectableStyle + '">' + html + '</span>';
    }

    // Usa il componente DSM se disponibile, altrimenti quello Ext standard.
    function make(name, fallback, cfg) {
      var Type = ux[name] || fallback;
      return new Type(cfg);
    }
    function button(text, handler, primary) {
      return make('Button', Ext.Button, {
        text: text,
        handler: handler,
        btnStyle: primary ? 'blue' : 'default',
      });
    }
    function display(label) {
      return make('DisplayField', Ext.form.DisplayField, {
        fieldLabel: label,
        htmlEncode: false,
        value: '—',
      });
    }
    function fieldSet(title, items) {
      return make('FieldSet', Ext.form.FieldSet, {
        title: title,
        autoHeight: true,
        labelWidth: 170,
        defaults: { anchor: '100%' },
        items: items,
      });
    }
    function formPanel(title, items, buttons) {
      return make('FormPanel', Ext.form.FormPanel, {
        title: title,
        autoScroll: true,
        padding: 20,
        labelWidth: 170,
        border: false,
        items: items,
        buttons: buttons,
        buttonAlign: 'left',
      });
    }

    function call(action, method, payload, done) {
      var session = (SYNO.SDS.Session && SYNO.SDS.Session.SynoToken) || '';
      Ext.Ajax.request({
        url:
          bridge +
          '?action=' +
          action +
          '&SynoToken=' +
          encodeURIComponent(session),
        method: method,
        headers: { 'X-SYNO-TOKEN': session },
        jsonData: payload,
        timeout: 70000,
        success: function (response) {
          done(null, Ext.decode(response.responseText));
        },
        failure: function (response) {
          var message = 'Servizio non raggiungibile.';
          try {
            message = Ext.decode(response.responseText).error || message;
          } catch {
            // Risposta non JSON: resta il messaggio generico.
          }
          done(message);
        },
      });
    }

    function box() {
      return (self.getMsgBox && self.getMsgBox()) || Ext.Msg;
    }
    function alertError(error) {
      box().alert('ReelKeeper', encode(error));
    }
    function confirm(message, onYes) {
      box().confirm('ReelKeeper', message, function (choice) {
        if (choice === 'yes') onYes();
      });
    }

    var fields = {
      state: display('Stato del servizio'),
      root: display('Cartella film'),
      tvRoot: display('Cartella serie TV'),
      token: display('Token TMDB'),
      package: display('Pacchetto'),
      server: display('Server'),
      web: display('Interfaccia web'),
      core: display('Modulo core'),
      shared: display('Modulo shared'),
      commit: display('Revisione'),
      built: display('Compilato il'),
    };
    var notice = make('DisplayField', Ext.form.DisplayField, {
      hideLabel: true,
      htmlEncode: false,
      value: '',
    });

    function restart() {
      confirm('Riavviare il server ReelKeeper?', function () {
        call('restart', 'POST', { approved: true }, function (error) {
          if (error) alertError(error);
          refresh();
        });
      });
    }
    function openWeb() {
      var url = 'http://' + window.location.hostname + ':3001/';
      if (lastStatus !== 'running') {
        alertError(
          'Il server non è in esecuzione (' +
            (statusText[lastStatus] || 'sconosciuto') +
            '). Completa la configurazione e riavvia prima di aprire ' +
            url,
        );
        return;
      }
      window.open(url, '_blank');
    }

    var statusPanel = formPanel(
      'Stato',
      [
        fieldSet('Servizio', [
          fields.state,
          fields.root,
          fields.tvRoot,
          fields.token,
          notice,
        ]),
        fieldSet('Versioni', [
          fields.package,
          fields.server,
          fields.web,
          fields.core,
          fields.shared,
          fields.commit,
          fields.built,
        ]),
      ],
      [
        button('Aggiorna', refresh),
        button('Riavvia server', restart),
        button('Apri interfaccia web', openWeb, true),
      ],
    );

    var libraryRoot = make('TextField', Ext.form.TextField, {
      fieldLabel: 'Cartella film',
      allowBlank: false,
    });
    var tvLibraryRoot = make('TextField', Ext.form.TextField, {
      fieldLabel: 'Cartella serie TV',
      emptyText: 'Stessa cartella dei film',
    });
    var tmdbToken = make('TextField', Ext.form.TextField, {
      fieldLabel: 'Token TMDB',
      inputType: 'password',
      emptyText: 'Lascia vuoto per mantenere il token attuale',
    });
    var autostart = make('Checkbox', Ext.form.Checkbox, {
      fieldLabel: 'Avvio automatico',
      boxLabel: 'Avvia il servizio insieme al pacchetto',
    });
    var settingsPanel = formPanel(
      'Impostazioni',
      [fieldSet('Server', [libraryRoot, tvLibraryRoot, tmdbToken, autostart])],
      [
        button(
          'Applica',
          function () {
            if (!libraryRoot.getValue()) return;
            confirm(
              'Salvare le impostazioni e riavviare il server?',
              function () {
                call(
                  'save',
                  'POST',
                  {
                    libraryRoot: libraryRoot.getValue(),
                    tvLibraryRoot: tvLibraryRoot.getValue(),
                    token: tmdbToken.getValue(),
                    autostart: autostart.getValue(),
                    approved: true,
                  },
                  function (error) {
                    if (error) alertError(error);
                    else tmdbToken.setValue('');
                    refresh();
                  },
                );
              },
            );
          },
          true,
        ),
      ],
    );

    var logPanel = make('Panel', Ext.Panel, {
      title: 'Log',
      autoScroll: true,
      border: false,
      bodyStyle: 'background:#fff',
      buttonAlign: 'left',
      buttons: [button('Aggiorna', refresh)],
    });
    function showLog(text) {
      var content = text || 'Nessun log disponibile.';
      // Non sostituire il DOM se invariato: farebbe perdere la selezione.
      if (content === lastLog) return;
      lastLog = content;
      var body = logPanel.body && logPanel.body.dom;
      var atBottom =
        !body || body.scrollHeight - body.scrollTop - body.clientHeight < 24;
      logPanel.update(
        '<pre style="margin:0;padding:12px;background:#fff;font:12px monospace;white-space:pre-wrap;word-break:break-all;' +
          selectableStyle +
          '">' +
          encode(content) +
          '</pre>',
      );
      if (body && atBottom) body.scrollTop = body.scrollHeight;
    }
    function render(data, fillForm) {
      var versions = data.versions || {};
      lastStatus = data.status;
      var color = { running: '#2e7d32', error: '#c62828' }[data.status];
      fields.state.setValue(
        selectable(
          '<span' +
            (color ? ' style="color:' + color + ';font-weight:bold"' : '') +
            '>' +
            encode(statusText[data.status] || data.status) +
            '</span>',
        ),
      );
      var set = function (field, value) {
        field.setValue(selectable(encode(String(value || '—'))));
      };
      set(fields.root, data.libraryRoot);
      set(fields.tvRoot, data.tvLibraryRoot || 'Stessa cartella dei film');
      set(fields.token, data.tokenConfigured ? 'Configurato' : 'Mancante');
      set(fields.package, versions.package);
      set(fields.server, versions.server);
      set(fields.web, versions.web);
      set(fields.core, versions.core);
      set(fields.shared, versions.shared);
      set(fields.commit, versions.commit);
      set(fields.built, versions.builtAt);
      notice.setValue(
        selectable(
          data.status === 'error'
            ? '<span style="color:#c62828">Il server ha segnalato un errore: controlla la scheda Log.</span>'
            : data.status === 'configuration_required'
              ? 'Imposta cartella film e token TMDB nella scheda Impostazioni.'
              : '',
        ),
      );
      if (fillForm) {
        libraryRoot.setValue(data.libraryRoot);
        tvLibraryRoot.setValue(data.tvLibraryRoot);
        autostart.setValue(data.autostart);
      }
    }

    function loadStatus(fillForm, done) {
      call('status', 'GET', undefined, function (error, data) {
        if (error) {
          lastStatus = '';
          fields.state.setValue(
            selectable(
              '<span style="color:#c62828">' + encode(error) + '</span>',
            ),
          );
        } else {
          render(data, fillForm);
        }
        if (done) done();
      });
    }
    function loadLog() {
      call('log', 'GET', undefined, function (error, data) {
        showLog(error ? error : data.log);
      });
    }
    function refresh() {
      loadStatus(true);
      loadLog();
    }
    // Aggiornamento periodico: non tocca i campi che l'utente sta modificando.
    function tick() {
      if (polling) return;
      polling = true;
      loadStatus(false, function () {
        polling = false;
      });
      loadLog();
    }
    function stopPolling() {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    }

    var tabs = make('TabPanel', Ext.TabPanel, {
      activeTab: 0,
      border: false,
      items: [statusPanel, settingsPanel, logPanel],
    });
    config = Ext.apply(
      {
        resizable: true,
        maximizable: true,
        minimizable: true,
        width: 760,
        height: 560,
        minWidth: 600,
        minHeight: 420,
        layout: 'fit',
        border: false,
        items: [tabs],
        listeners: {
          afterrender: function () {
            refresh();
            timer = window.setInterval(tick, 5000);
          },
          beforedestroy: stopPolling,
          close: stopPolling,
        },
      },
      config,
    );
    this.callParent([config]);
  },
});
