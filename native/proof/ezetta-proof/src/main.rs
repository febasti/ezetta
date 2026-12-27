//! Checks spelling and grammar for Ezetta.
//!
//! Usage: `ezetta-proof <folder with the data>`
//!
//! Each line of the standard input is a request in JSON, each line of the standard output the answer to it, in the same
//! order:
//!
//! ```json
//! {"id":1,"check":{"language":"de-DE","level":"default","disabledRules":[],"disabledCategories":[],"units":[[{"text":"Das ist ein Tset."}]]}}
//! {"id":1,"result":[[{"offset":12,"length":4,"message":"…","rule":{…},"replacements":[{"value":"Test"}]}]]}
//! ```
//!
//! For the synonyms, it says what a word is in its sentence, and has the forms of other words for the tags of such a
//! reading (`gender` only for German nouns, which keep their own):
//!
//! ```json
//! {"id":2,"analyze":{"language":"de-DE","text":"Die Ergebnisse sind da.","from":4,"to":14}}
//! {"id":2,"result":[{"lemma":"Ergebnis","tag":"SUB:NOM:PLU:NEU"}]}
//! {"id":3,"inflect":{"language":"de-DE","tags":["SUB:NOM:PLU:NEU"],"words":["Resultat"]}}
//! {"id":3,"result":[{"word":"Resultat","byTag":{"SUB:NOM:PLU:NEU":[{"form":"Resultate","gender":"NEU"}]}}]}
//! ```
//!
//! A unit which could not be checked is `null` in the answer, a request which could not be answered has an `error` in
//! place of the `result`. The program ends when its input is closed. What goes wrong is written to the standard error,
//! never with the text of the writer.

mod annotated;
mod checker;
mod words;

use checker::{CheckRequest, Checker};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufRead, BufWriter, Write};
use words::{AnalyzeRequest, InflectRequest};

#[derive(Deserialize)]
struct Request {
    id: u64,
    #[serde(flatten)]
    task: Task,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Task {
    Check(CheckRequest),
    Analyze(AnalyzeRequest),
    Inflect(InflectRequest),
}

/// The answer to a line of the input.
fn answer(line: &str, checker: &mut Checker) -> Value {
    let request: Request = match serde_json::from_str(line) {
        Ok(request) => request,
        Err(error) => {
            // the ID, if there is one, so that nobody waits for this answer
            let id = serde_json::from_str::<Value>(line).ok().and_then(|value| value.get("id")?.as_u64());
            // only the place: the message can quote the request
            let place = format!("not a request, at character {}", error.column());
            return json!({ "id": id, "error": place });
        }
    };
    let result = match request.task {
        Task::Check(task) => checker.check(&task).map(|result| json!(result)),
        Task::Analyze(task) => checker.analyze(&task).map(|result| json!(result)),
        Task::Inflect(task) => checker.inflect(&task).map(|result| json!(result)),
    };
    match result {
        Ok(result) => json!({ "id": request.id, "result": result }),
        Err(error) => json!({ "id": request.id, "error": error }),
    }
}

fn main() -> io::Result<()> {
    let folder = match std::env::args_os().nth(1) {
        Some(folder) => folder.into(),
        None => {
            eprintln!("usage: ezetta-proof <folder with the data>");
            std::process::exit(2);
        }
    };
    // the message of a panic can quote the text which is checked, the place in the code cannot
    std::panic::set_hook(Box::new(|info| {
        if let Some(place) = info.location() {
            eprintln!("a mistake at {place}");
        }
    }));
    let mut checker = Checker::new(folder);
    let mut output = BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        serde_json::to_writer(&mut output, &answer(&line, &mut checker))?;
        writeln!(output)?;
        output.flush()?;
        for rule in nlprule::Rules::take_failed_rules() {
            eprintln!("the rule {rule} has failed");
        }
    }
    Ok(())
}
