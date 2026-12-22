/**
 * The general section's temporary-files card: the cleanup switch, the age field its Save commits and the
 * hint that carries the rule — drawn from the section's picture alone.
 *
 * A package-local part beside the page's entry, pulled by `client.general.js` with `require.async` and
 * created before the section is seated. The acts it is handed are the section's; it owns only the drawing.
 * The picture is the host route's: the card never invents an age, an on/off state or whether it may write.
 */
window.__ModuleLoader__.load({
  id: '@coreness/ui',
  chunk: 'client.general.tidy.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** The card's drawing, made once over the section's words and the page's status surface. */
    function create({ t: words, kit }) {
      /** The card head's answer strip: the page's room, drawn always and empty while nothing is said. */
      function answerStrip(note) {
        return h('span', {
          key: 'answer',
          className: 'coreness-answer',
          'data-tone': note === null ? undefined : note.tone,
          role: 'status',
          'aria-live': 'polite',
        }, note === null ? '' : note.text);
      }

      /**
       * The temporary-files card: one check that writes the switch at once, one constant hint, and the age
       * the Save press commits.
       *
       * The hint stands above the age field because it names the rule for that field too; it is permanent,
       * so a toggle or a press adds no line and moves nothing. The checkbox, the input and the button wait
       * while the picture is not editable or a write is in flight, and the picture — never a pressed copy —
        * is what they report. A failed read keeps the last picture for the eye, says `Not read` and holds the
        * controls until a read answers again, as the proxy card does; the strip is the page's answer room,
        * empty until a press or a refused read says its one word. An age the picture cannot take is marked
        * on the input and keeps Save away.
       */
      function tidyCard(state, act) {
        const picture = state.tidy ?? null;
        const missing = state.tidyMissing === true;
        const fault = state.tidyFault === true;
        const busy = state.tidyBusy !== null && state.tidyBusy !== undefined;
        const editable = !fault && picture !== null && picture.editable === true;
        const waiting = !editable || busy;
        const draft = state.tidyDraft ?? '';
        const invalid = state.tidyInvalid === true;
        const stripNote = state.tidyNote
          ?? (fault
            ? { tone: 'fault', text: words('state.unread') }
            : missing ? { tone: 'plain', text: words('tidy.notAvailable') } : null);
        /* The bounds are the host schema's, carried by the picture; without one the schema's own pair is
           the fallback the section judges a draft by too. */
        const min = Number.isInteger(picture?.minDays) ? picture.minDays : 1;
        const max = Number.isInteger(picture?.maxDays) ? picture.maxDays : 3650;
        return h('li', { key: 'tidy', className: 'coreness-card-box' }, [
          h('div', { key: 'head', className: 'coreness-card-head coreness-general-head' }, [
            h('h4', { key: 'title', className: 'coreness-sectionTitle' }, words('tidy.title')),
            answerStrip(stripNote),
          ]),
          h('div', { key: 'body', className: 'coreness-card-body' }, [
            h('label', { key: 'check', className: 'coreness-check' }, [
              h('input', {
                key: 'box',
                type: 'checkbox',
                checked: picture?.enabled === true,
                disabled: waiting,
                onChange: (event) => act.tidyEnabled(event.target.checked),
              }),
              h('span', { key: 'word' }, words('tidy.label')),
            ]),
            h('p', { key: 'hint', className: 'coreness-dim' }, words('tidy.hint')),
            h('div', { key: 'field', className: 'coreness-field' }, [
              h('div', { key: 'label', className: 'coreness-fieldLabel' }, [
                h('label', { key: 'word', htmlFor: 'general-tidy-days' }, words('tidy.field')),
              ]),
              h('div', { key: 'row', className: 'coreness-general-field' }, [
                h('input', {
                  key: 'input',
                  id: 'general-tidy-days',
                  className: 'coreness-field-box coreness-general-input',
                  type: 'number',
                  min,
                  max,
                  step: 1,
                  value: draft,
                  disabled: waiting,
                  'aria-invalid': invalid ? 'true' : 'false',
                  onChange: (event) => act.tidyField(event.target.value),
                }),
                h('span', { key: 'unit', className: 'coreness-dim' }, words('tidy.unit')),
                h('button', {
                  key: 'save',
                  type: 'button',
                  className: 'coreness-button',
                  'data-tone': 'primary',
                  disabled: waiting || invalid,
                  onClick: () => act.saveTidy(),
                }, words('tidy.save')),
              ]),
            ]),
          ]),
        ]);
      }

      return {
        /** The one card the temporary-files feature adds to the section's list, after the proxy card. */
        cards: (state, act) => [tidyCard(state, act)],
      };
    }

    return { create };
  },
});
