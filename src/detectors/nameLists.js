/**
 * Small word lists for personName.js, all in lower case.
 * shortcut: a hand-made list, weighted to common names in Latin letters; replace it with a
 * larger public list when real use shows which names are missed.
 * @param {string} text
 */
const words = (text) => new Set(text.trim().split(/\s+/));

/** Given names that are almost never another word, so one alone is enough. */
export const GIVEN_NAMES = words(`
  aarav aarti abhay abhijit abhinav abhishek aditi aditya aishwarya ajay ajit akanksha akhil akshay alok
  amit amitabh amrita anil anirudh anita anjali ankit ankita ankur anupam anuradha anushka aparna
  archana arjun arpita arun aruna arvind ashish ashok ashwin ashwini atul ayesha ayush balaji bharati
  bhaskar bhavana bhavna bhupendra chandan chetan chitra deepa deepak deepika devendra dhananjay dhruv
  dilip dinesh divya fatima farhan gajendra ganesh gaurav gauri gayathri gayatri geeta geetha girish gita
  gopal govind gurpreet hardik harish harpreet harsh harsha harshad hemant hemlata himanshu imran indira
  irfan ishaan ishita jagdish jaspreet jayant jayanti jayesh jitendra kailash kalpana kalyani karan
  karthik kartik kavita kavitha kavya keshav ketan khushi kishore krithika kunal lalita lalitha lokesh
  madhavi madhuri mahendra mahesh mamta mangesh manish manisha manju manjunath manoj mayank mayur meena
  meenakshi meera megha mohammad mohammed mohini mohit mukesh mukul murali murugan nagesh namrata nandini
  narayanan narendra naresh naveen neelam neeraj neeta neha nikhil nikita nilesh nirmala nisha nitin
  padma padmavathi pallavi pankaj parvathi parvati pooja prabhakar prachi pradeep prakash pramod pranav
  prasanna prashant prateek praveen preeti prema priya priyanka puneet purnima radhika raghav raghu
  rahul rajan rajani rajendra rajesh rajeev rajiv rajkumar rajni rakesh ramakant ramesh ranjit rashmi
  ravi ravindra rekha renuka revathi riddhi rishabh rithika ritesh ritika ritu riya rohan rohini rohit
  roshni rukmini rupali sachin sahil sameer samir sandeep sandhya sangeeta sangeetha sanjana sanjay
  sanjeev santosh sarita sarojini satish savita savitri shabana shailesh shalini shankar sharada sharad
  shashank sheetal shekhar shilpa shivani shobha shreya shruti shubham shweta siddharth simran sneha
  sonal sonali srinivas srinivasan subhash subramanian sudha sudhir sujata sujatha sukanya suman sumit
  sundar sunil sunita suresh surekha surendra sushant sushil sushila swapnil swati tanvi tarun
  tejas trupti tushar uday ujjwal umesh usha vaibhav vaishali vandana vani varsha varun vasant vasudha
  venkatesh vidya vijay vijaya vikas vikram vimala vinay vineet vinod vipul virendra vishal vishnu vivek
  yash yogesh yusuf zainab
`);

/** Given names that are also an ordinary word, a god, a river or a job. They need a second sign. */
export const AMBIGUOUS_GIVEN_NAMES = words(`
  akash amar anand asha bala bharat chandra dev durga ganga gauri gopi hari indra isha jaya jyoti kala kamal
  kamala karthika kaveri kiran krishna lakshmi lata laxmi leela madhu mani maya mohan nanda narayan
  narayana om pratap pushpa radha raj raja rajan rama ram rani ratan roopa roshan sagar sai sarala
  saraswati satya seema shanti shiva shyam siddhi sita sonu surya tara tulsi uma vasudev veena yamuna
  abdul ali amina john joseph mary thomas george
`);

/** Middle parts that are often followed by one more name, so they do not end a name. */
const MIDDLE_NAMES = `kumar kumari singh lal chand devi prasad nath kaur begum bai bhai ben bano babu raj dev`;

export const FAMILY_NAMES = words(`
  ${MIDDLE_NAMES}
  agarwal aggarwal agrawal ahuja anand ansari arora bajpai balakrishnan bandyopadhyay banerjee bansal
  basu bhandari bhardwaj bhargava bhat bhatia bhatt bhattacharya bhattacharjee biswas bora borah bose
  chakraborty chatterjee chaturvedi chaudhari chaudhary chauhan chavan chawla chopra choudhary choudhury
  dalal das dasgupta deka desai deshmukh deshpande dey dhawan dhillon dixit doshi dubey dutta fernandes
  gaikwad gandhi ganguly garg ghosh gill goel gogoi goswami goyal grewal gupta hegde iyengar iyer jadhav
  jain jha jindal joshi kadam kamble kapadia kapoor kapur kashyap kaul khan khanna khatri khurana kohli
  krishnan krishnamurthy kulkarni malhotra malik mathur meher mehra mehta menon mishra misra mittal modi
  mohanty mukherjee mukhopadhyay murthy murty naidu naik nair nambiar narang narayan narayanan natarajan
  nayak oberoi padhi pandey pandit panicker parekh parikh parmar patel pathak patil patnaik pawar pereira
  pillai pinto pradhan puri qureshi raghavan rai rajagopal rajput raman ramachandran rana ranganathan rao
  rastogi rathod rathore raut rawat reddy roy sahni sahoo sahu saini salunkhe sankaran sarkar sawant
  saxena sehgal sen sengupta seth sethi shah shaikh sharma sheikh shenoy shetty shinde shukla siddiqui
  sinha solanki soni sood srinivasan srivastava subramaniam subramanian subramanyam sundaram swamy taneja
  thakkar thakre thakur thapa thapar tiwari tripathi trivedi tyagi upadhyay varghese varma vaidya
  venkataraman venkatesan verma vohra vyas wadhwa walia yadav
`);

export const MIDDLE = words(MIDDLE_NAMES);

/** Words that say the name belongs to a place, a company or an event: "Rajiv Gandhi Hospital". */
export const NOT_A_PERSON_AFTER = words(`
  academy agencies agency airport apartments associates auto award bank bazaar beach bhavan bhawan block
  bridge brothers bros canal cement centre center chaturthi chowk clinic college colony company complex
  constructions corp corporation dairy dam district electricals electronics enclave enterprise enterprises
  estate finance flyover foods foundation gali ganj garden gardens ghat group hall hospital hospitals
  hostel hotel house inc industries industrial infotech institute international jayanti jewellers junction
  lab laboratories labs lake layout limited llp ltd mandir marg market marg medical medicals memorial
  mill mills motors nagar nalla national nursing park pathlabs path petroleum pharma pharmacy plaza pooja
  puja puram pur pvt railway residency restaurant river road sadan sagar scheme school society software
  solutions sons space stadium station store stores street studio studios supermarket sweets technologies
  temple textiles tower towers traders trading transport travels trust university vihar yojana warehouse
`);

/** Words in a name position that are not names. They end a name and never start one. */
export const NOT_NAMES = words(`
  january february march april may june july august september october november december
  jan feb mar apr jun jul aug sep sept oct nov dec
  monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun today tomorrow
  yesterday diwali holi eid christmas pongal onam navratri

  agra ahmedabad ajmer aligarh allahabad amritsar aurangabad bangalore bareilly belgaum bengaluru
  bhopal bhubaneswar bikaner bokaro bombay calcutta calicut chandigarh chennai cochin coimbatore cuttack
  darjeeling dehradun delhi dhanbad dharwad durgapur erode faridabad gandhinagar gaya ghaziabad goa
  gorakhpur gulbarga guntur gurgaon gurugram guwahati gwalior haridwar hosur howrah hubli hyderabad imphal
  indore itanagar jabalpur jaipur jalandhar jammu jamnagar jamshedpur jhansi jodhpur kakinada kanpur
  kochi kolhapur kolkata kollam kota kottayam kozhikode lucknow ludhiana madras madurai mangalore
  mangaluru meerut moradabad mumbai mysore mysuru nagpur nashik navi nellore noida ooty panaji patiala
  patna pondicherry puducherry pune raipur rajkot ranchi rishikesh rourkela salem shillong shimla siliguri
  solapur srinagar surat thane thiruvananthapuram thrissur tiruchirappalli tirupati trichy trivandrum
  udaipur udupi ujjain vadodara varanasi vellore vijayawada visakhapatnam vizag warangal
  andhra arunachal assam bihar chhattisgarh gujarat haryana himachal jharkhand karnataka kashmir kerala
  ladakh lanka madhya maharashtra manipur meghalaya mizoram nadu nagaland odisha pradesh punjab rajasthan
  sikkim tamil telangana tripura uttar uttarakhand west north south east bengal india indian bharat nepal
  bangladesh pakistan china dubai london america

  allegra amlodipine amoxicillin aspirin atorvastatin augmentin azee azithromycin betadine brufen
  calpol cetirizine ciprofloxacin cobadex combiflam crocin digene disprin dolo ecosprin eldoper
  electral flagyl gelusil glycomet ibuprofen insulin lantus levocetirizine limcee losartan meftal
  metformin metronidazole montair montek novamox omeprazole ondansetron ors pantocid pantoprazole pan
  paracetamol rantac shelcal sinarest taxim telma telmisartan thyronorm volini vicks zincovit zerodol zyrtec
  tab tablet tablets cap capsule syrup injection inj ointment drops dose mg ml vaccine
  fever cough cold pain headache diabetes dengue malaria typhoid covid cancer asthma allergy hypertension
  severe acute chronic mild blood sugar pressure urine test report scan xray mri ecg icu opd ipd ward bed
  surgery diagnosis treatment prescription discharge admission admitted summary history complains complaint
  complaints symptoms medicine medication medications care education safety portal records record visit visits
  appointment appointments follow followup consultation emergency health

  a an the and or but if when while then so as at by for from in into of off on onto out over to up with
  without is are was were be been has have had having do does did will would shall should can could must
  not no yes this that these those there here it its he she they we you i my your his her their our me him
  them us who whom whose what which where why how all any each every some more most other another new old
  please kindly dear hello hi hey thanks thank regards sincerely contact call calls called email mail message
  msg text ask asked tell told send sent meet met see saw saying says said write wrote note notes notice also
  advised prescribed recommended suggested examined came went visited paid signed joined left
  after before because about since until during between under above only just very first second third last
  next now later soon always never again still yet let lets make made give gave get got take took use used
  need needs want wants help find found check verify confirm confirmed create created update updated add
  added pay paid book booked open close start stop return refer referred bring buy sell order orders
  summarise summarize translate draft explain describe list show compare review schedule invoice receipt
  bill bills payment payments amount fees fee total balance refund transfer account accounts number numbers
  no id ids card cards code otp pin password date dob birth age aged sex gender male female year years yrs
  month months day days time address addr city state country phone mobile mob tel fax whatsapp website
  aadhaar aadhar abha pan upi ifsc gst gstin passport voter licence license policy insurance claim
  name names patient patients customer client employee manager director officer engineer teacher student
  driver nurse doctor doctors dr mr mrs ms miss prof shri shree smt shrimati sir madam ji late father
  mother son daughter wife husband brother sister child guardian relation relative spouse nominee
  from sender receiver subject re cc bcc details detail information info data form page section chapter
  figure table step question answer example sample version file folder project team office department
  government ministry court police army minister president chief high supreme general human resources
  english hindi marathi gujarati bengali telugu kannada malayalam urdu sanskrit
  google microsoft amazon apple facebook meta excel word windows office android whatsapp chatgpt gemini
  chat gpt openai paytm phonepe flipkart
  worker workers universe world bedroom unknown none nil null undefined true false string self same
  married single unmarried hindu muslim christian sikh indian signature signed occupation dated
`);

/** Medicines are too many to list; these endings are used for medicines, not for people. */
export const MEDICINE_ENDING =
  /(?:cillin|mycin|floxacin|oxacin|cycline|azole|prazole|statin|sartan|dipine|formin|gliptin|gliflozin|olol|profen|setron|tidine|etamol|butamol|umab|[ao]vir|sivir|tamivir|zepam)$/;

/** English words that are also a name: masked after "Mr", but not everywhere else in the text. */
export const COMMON_ENGLISH = words(`will mark rose may grace hope bill sunny baby honey joy faith king young long`);
