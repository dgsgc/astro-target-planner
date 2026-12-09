using NINA.Equipment.Interfaces.Mediator;
using NINA.Plugin;
using NINA.PlateSolving.Interfaces;
using NINA.WPF.Base.Interfaces.Mediator;
using NINA.Plugin.Interfaces;
using NINA.Profile;
using NINA.Profile.Interfaces;
using System;
using System.ComponentModel;
using System.ComponentModel.Composition;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using System.Windows.Input;

namespace MosaicPlannerBridge {

    /// <summary>
    /// The plugin: runs the bridge's small web server while it's switched on. Its settings
    /// (on/off, the port and the paired browsers) are on the plugin's page in N.I.N.A. and
    /// kept per profile. It's off until switched on, and a browser has to be paired before
    /// it can read or add anything (see Access.cs).
    /// </summary>
    [Export(typeof(IPluginManifest))]
    public class BridgePlugin : PluginBase, INotifyPropertyChanged, IAccessStore {
        readonly IProfileService profileService;
        readonly IPluginOptionsAccessor settings;
        readonly BridgeServer server;
        readonly Access access;
        readonly CameraAngle angle;

        [ImportingConstructor]
        public BridgePlugin(IProfileService profileService, IRotatorMediator rotator, IImagingMediator imaging, IPlateSolverFactory plateSolvers) {
            this.profileService = profileService;
            settings = new PluginOptionsAccessor(profileService, Guid.Parse(Identifier));
            access = new Access(this);
            access.Changed += () => { Changed(nameof(Pairing)); Changed(nameof(PairedText)); };
            angle = new CameraAngle(profileService, rotator, imaging, plateSolvers);
            server = new BridgeServer(profileService, access, angle);
            PairCommand = new Command(() => { access.NewCode(); Changed(nameof(Pairing)); });
            ForgetCommand = new Command(() => { access.ForgetAll(); Changed(nameof(Pairing)); Changed(nameof(PairedText)); });
            profileService.ProfileChanged += OnProfileChanged;
            Apply();
        }

        string IAccessStore.ActiveProfileId => profileService.ActiveProfile.Id.ToString();

        System.Collections.Generic.IReadOnlyList<string> IAccessStore.TokenHashes {
            get => settings.GetValueString("PairedTokens", "").Split(',', StringSplitOptions.RemoveEmptyEntries);
            set => settings.SetValueString("PairedTokens", string.Join(",", value));
        }

        public ICommand PairCommand { get; }
        public ICommand ForgetCommand { get; }

        /// <summary>The pairing code to type on the Add page, while there is one.</summary>
        public string Pairing => access.PendingCode is { } p
            ? $"Pairing code: {p.Code[..3]} {p.Code[3..]}   (type it on the Add page before {p.Until.ToLocalTime():HH:mm}; it works once)"
            : "";

        public string PairedText => access.PairedCount switch {
            0 => "No browsers paired with this profile yet. The Add page asks for a code the first time.",
            1 => "1 browser paired with this profile.",
            int n => $"{n} browsers paired with this profile.",
        };

        public override Task Teardown() {
            profileService.ProfileChanged -= OnProfileChanged;
            angle.Detach();
            server.Stop();
            return base.Teardown();
        }

        /// <summary>Whether the planner may send to this PC (the server listens only while this is on). Off until switched on.</summary>
        public bool Enabled {
            get => settings.GetValueBoolean(nameof(Enabled), false);
            set {
                if (value == Enabled) return;
                settings.SetValueBoolean(nameof(Enabled), value);
                Apply();
                Changed();
            }
        }

        /// <summary>The port it listens on. The planner uses 1891 unless the rig's N.I.N.A. PC setting says "address:port".</summary>
        public int Port {
            get => settings.GetValueInt32(nameof(Port), BridgeServer.DefaultPort);
            set {
                if (value < 1024 || value > 65535) { Changed(); return; }   // refused: show the old value again
                if (value == Port) return;
                settings.SetValueInt32(nameof(Port), value);
                Apply();
                Changed();
            }
        }

        public string Status => server.Running
            ? $"On: listening on port {server.Port}. Check it with http://localhost:{server.Port}/ in a browser on this PC."
            : Enabled
                ? $"Couldn't listen on port {Port}. Is another program using it? Try another port."
                : "Off: the planner can't send to this PC. Switch it on to let paired browsers add targets.";

        void Apply() {
            if (Enabled) {
                if (!server.Running || server.Port != Port) server.Start(Port);
            } else {
                server.Stop();
            }
            Changed(nameof(Status));
        }

        void OnProfileChanged(object? sender, EventArgs e) {
            access.CancelCode();
            Apply();
            Changed(nameof(Enabled));
            Changed(nameof(Port));
            Changed(nameof(Pairing));
            Changed(nameof(PairedText));
        }

        sealed class Command : ICommand {
            readonly Action run;
            public Command(Action run) { this.run = run; }
            public event EventHandler? CanExecuteChanged { add { } remove { } }
            public bool CanExecute(object? parameter) => true;
            public void Execute(object? parameter) => run();
        }

        public event PropertyChangedEventHandler? PropertyChanged;
        void Changed([CallerMemberName] string? name = null) => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
    }
}
