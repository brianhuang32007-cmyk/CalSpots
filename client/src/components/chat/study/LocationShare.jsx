import { useEffect, useState } from 'react';
import { ChevronLeft, LoaderCircle, LocateFixed, MapPin, Navigation, Radio } from 'lucide-react';
import { useToast } from '../../Toast.jsx';
import { Segmented } from '../../settings/ui.jsx';
import { formatTime } from '../../../lib/format.js';
import StudyModal from './StudyModal.jsx';
import { PinPicker, StillMap } from './MiniMap.jsx';
import { getLastFix, getPosition } from './geo.js';
import { startLiveShare, useLiveShare } from './liveShare.js';
import { showNewMessage } from './studyApi.js';

const DURATIONS = [
  { value: '15m', label: '15 min' },
  { value: '1h', label: '1 hour' },
  { value: 'until_stopped', label: 'Until I stop' },
];

function Choice({ icon: Icon, title, children, onClick }) {
  return (
    <button type="button" className="study-choice" onClick={onClick}>
      <Icon aria-hidden="true" />
      <span className="study-choice__text">
        <span className="study-choice__title">{title}</span>
        <span className="study-choice__desc">{children}</span>
      </span>
    </button>
  );
}

const accuracyText = (m) => (m <= 10 ? 'Accurate to a few meters' : m < 1000 ? `Accurate to about ${m} m` : 'Rough location (more than 1 km off)');

/** Attach menu item "Location": send it once, share it live, or drop a pin. */
export default function LocationShare({ groupId, group, me, onClose, send }) {
  const toast = useToast();
  const live = useLiveShare();
  const precise = me?.settings?.privacy?.preciseLocation !== false;
  const appearance = me?.settings?.appearance;
  const [step, setStep] = useState('choose'); // choose | once | live | pin
  const [once, setOnce] = useState({ status: 'idle', fix: null, error: '' });
  const [duration, setDuration] = useState('15m');
  const [liveError, setLiveError] = useState('');
  const [pin, setPin] = useState(null);

  const findMe = async () => {
    setOnce({ status: 'locating', fix: null, error: '' });
    try { setOnce({ status: 'found', fix: await getPosition({ precise }), error: '' }); }
    catch (err) { setOnce({ status: 'error', fix: null, error: err.message }); }
  };
  // Choosing "current location" is the request: the browser's permission prompt appears now, and
  // nothing is sent until "Send location" is pressed.
  useEffect(() => { if (step === 'once' && once.status === 'idle') findMe(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendMessage = (location) => {
    onClose();
    Promise.resolve()
      .then(() => send({ type: 'location', location }))
      .catch((err) => { if (err?.retryAfter) toast(err?.message || 'Your location didn’t send. Try again.'); }); // other failures show on the message with Retry
  };

  const startLive = async () => {
    setLiveError('');
    try {
      const message = await startLiveShare({ groupId, groupName: group?.name, duration, precise });
      onClose();
      showNewMessage(groupId, message);
      const until = message?.live?.expiresAt ? formatTime(message.live.expiresAt, appearance) : '';
      toast(duration === 'until_stopped' ? 'Sharing your live location until you stop' : `Sharing your live location until ${until}`);
    } catch (err) {
      setLiveError(err.message || 'Live location didn’t start. Try again.');
    }
  };

  const back = <button type="button" className="btn btn--ghost study-back" onClick={() => setStep('choose')}><ChevronLeft aria-hidden="true" />Back</button>;
  const sharingElsewhere = live.share && live.share.groupId !== groupId;

  if (step === 'choose') {
    return (
      <StudyModal title="Share a location" onClose={onClose} size="sm">
        <div className="study-choices">
          <Choice icon={LocateFixed} title="Send my current location" onClick={() => setStep('once')}>Sends where you are now, once.</Choice>
          <Choice icon={Radio} title="Share live location" onClick={() => setStep('live')}>Your dot moves on the group’s map for as long as you choose.</Choice>
          <Choice icon={MapPin} title="Drop a pin" onClick={() => { setPin(null); setStep('pin'); }}>Pick a place on the map, like where to meet.</Choice>
        </div>
      </StudyModal>
    );
  }

  if (step === 'once') {
    const { status, fix, error } = once;
    return (
      <StudyModal
        title="Send my current location"
        onClose={onClose}
        footer={<>{back}<button type="button" className="btn btn--primary" disabled={status !== 'found'} onClick={() => sendMessage({ lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy })}>Send location</button></>}
      >
        <div className="stack-2">
          {status === 'locating' && (
            <p className="locate-status" role="status"><LoaderCircle className="spin" aria-hidden="true" /><span>Finding where you are… If your browser asks, allow location.</span></p>
          )}
          {status === 'error' && (
            <div className="stack-2" role="alert">
              <p className="body-14">{error}</p>
              <div className="row wrap">
                <button type="button" className="btn btn--secondary" onClick={findMe}>Try again</button>
                <button type="button" className="btn btn--ghost" onClick={() => { setPin(getLastFix()); setStep('pin'); }}>Drop a pin instead</button>
              </div>
            </div>
          )}
          {status === 'found' && (
            <>
              <StillMap lat={fix.lat} lng={fix.lng} zoom={17} label="Map of your current location" />
              <p className="label-12 secondary">{accuracyText(fix.accuracy)}. Members of {group?.name || 'this group'} will see this spot on a map and the nearest study spot.</p>
            </>
          )}
        </div>
      </StudyModal>
    );
  }

  if (step === 'live') {
    return (
      <StudyModal
        title="Share live location"
        onClose={onClose}
        size="sm"
        footer={<>{back}<button type="button" className="btn btn--primary" onClick={startLive} disabled={live.starting} aria-busy={live.starting || undefined}>{live.starting ? 'Starting…' : 'Start sharing'}</button></>}
      >
        <div className="stack-4">
          <div className="stack-2">
            <span className="field__label" id={`live-dur-${groupId}`}>For how long</span>
            <Segmented name={`live-dur-${groupId}`} value={duration} options={DURATIONS} onChange={setDuration} labelledBy={`live-dur-${groupId}`} />
          </div>
          <p className="body-14 secondary">
            Members of {group?.name || 'this group'} see your position update while this page is open. You can stop any time from the bar at the top of the chat.
            {duration === 'until_stopped' && ' It also stops on its own after 8 hours.'}
          </p>
          {sharingElsewhere && <p className="form-alert">You’re sharing live location in {live.share.groupName || 'another group'}. Starting here stops that one.</p>}
          {liveError && <p className="field__hint field__hint--error" role="alert">{liveError}</p>}
        </div>
      </StudyModal>
    );
  }

  // Drop a pin
  return (
    <StudyModal
      title="Drop a pin"
      onClose={onClose}
      footer={<>{back}<button type="button" className="btn btn--primary" disabled={!pin} onClick={() => sendMessage({ lat: pin.lat, lng: pin.lng, accuracy: 0, label: 'Dropped pin' })}>Send pin</button></>}
    >
      <div className="stack-2">
        <div className="study-pin-picker__frame">
          <PinPicker pos={pin} onPlace={setPin} start={pin || getLastFix()} />
        </div>
        <p className="locate-status" role="status">
          {pin ? <Navigation aria-hidden="true" /> : <MapPin aria-hidden="true" />}
          <span>{pin ? 'Pin placed. Drag it or tap somewhere else to move it.' : 'Tap the map where you want the pin.'}</span>
        </p>
      </div>
    </StudyModal>
  );
}
